#!/bin/bash
# Kiosk watchdog + nightly Firefox restart. Run ON the dashboard: sudo bash kiosk-watchdog.sh
# Installs from the PINNED commit TARGET (git show), never the working tree. Live main.js / layout-log.php must equal BASE;
# the new user files must not exist yet. Root is only needed for the two web files; the watchdog runs as jim (no sudo).
# After PASS: hard-reload the kiosk so it loads the heartbeat code (the watchdog's heartbeat check arms itself on the first one).
# Rollback: sudo bash <repo>/deploy/rollback-kiosk-watchdog.sh
set -uo pipefail
SRC=$(cd "$(dirname "$0")/.." && pwd); BASE=90279c5; TARGET=d427aa7
TS=$(date +%Y%m%d-%H%M%S); BK=/home/jim/backups/kiosk-watchdog-$TS
H=/home/jim; U=$H/.config/systemd/user
WEB=(var/www/html/js/main.js var/www/html/php/layout-log.php)
NEW=(home/jim/bin/dashboard-watchdog home/jim/bin/dashboard-kiosk-restart
     home/jim/.config/systemd/user/dashboard-watchdog.service
     home/jim/.config/systemd/user/dashboard-kiosk-nightly.service
     home/jim/.config/systemd/user/dashboard-kiosk-nightly.timer)
die() { echo "ABORT: $*"; echo "RESULT: FAIL"; exit 1; }
[[ $EUID -eq 0 ]] || die "run with sudo"
OWNER=$(stat -c %U "$SRC"); REF=$(mktemp -d); trap 'rm -rf "$REF"' EXIT
show() { mkdir -p "$(dirname "$3")"; runuser -u "$OWNER" -- git -C "$SRC" show "$1:$2" > "$3" 2> "$REF/err" || die "git show $1:$2: $(head -2 "$REF/err")"; }
JU() { runuser -u jim -- env XDG_RUNTIME_DIR=/run/user/1000 DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/1000/bus "$@"; }
for P in "${WEB[@]}"; do show "$BASE" "$P" "$REF/base/$P"; show "$TARGET" "$P" "$REF/t/$P"; done
for P in "${NEW[@]}"; do show "$TARGET" "$P" "$REF/t/$P"; done
echo "installing from $TARGET ($(runuser -u "$OWNER" -- git -C "$SRC" log -1 --format=%s "$TARGET" | cut -c1-70))"

# --- drift / preconditions: nothing changed yet ---
for P in "${WEB[@]}"; do cmp -s "$REF/base/$P" "/$P" || die "live /$P differs from $BASE (drift); nothing changed"; done
for P in "${NEW[@]}"; do [[ ! -e /$P ]] || cmp -s "$REF/t/$P" "/$P" || die "/$P exists and differs from $TARGET; not overwriting"; done
for P in home/jim/bin/dashboard-watchdog home/jim/bin/dashboard-kiosk-restart; do bash -n "$REF/t/$P" || die "$P syntax"; done
id -nG jim | grep -qw adm || die "jim is not in the adm group (needed to read the kernel journal)"
JU journalctl -k -n 1 -q >/dev/null 2>&1 || die "jim cannot read the kernel journal"
[[ -S /run/user/1000/bus ]] || die "jim's user bus is not running (is the kiosk session logged in?)"
[[ -d /var/lib/dashboard && $(stat -c %U /var/lib/dashboard) == www-data ]] || die "/var/lib/dashboard missing or not www-data's"

# --- backup ---
install -d -m 700 -o jim -g jim "$BK"
tar -czf "$BK/html-$TS.tar.gz" -C / var/www/html usr/local/bin/dashboard && tar -tzf "$BK/html-$TS.tar.gz" >/dev/null || die "backup"
for P in "${WEB[@]}"; do cp -a "/$P" "$BK/"; done; echo "backup: $BK"

# --- install ---
for P in "${WEB[@]}"; do install -o www-data -g www-data -m 644 "$REF/t/$P" "/$P"; done
install -o jim -g jim -m 755 "$REF/t/home/jim/bin/dashboard-watchdog" "$H/bin/dashboard-watchdog"
install -o jim -g jim -m 755 "$REF/t/home/jim/bin/dashboard-kiosk-restart" "$H/bin/dashboard-kiosk-restart"
install -d -o jim -g jim -m 755 "$H/.config/systemd" "$U"
for n in dashboard-watchdog.service dashboard-kiosk-nightly.service dashboard-kiosk-nightly.timer; do
  install -o jim -g jim -m 644 "$REF/t/home/jim/.config/systemd/user/$n" "$U/$n"
done

# --- verify ---
fail=0; ok() { echo "ok   $*"; }; bad() { echo "FAIL $*"; fail=1; }
for P in "${WEB[@]}" "${NEW[@]}"; do cmp -s "$REF/t/$P" "/$P" && ok "/$P == $TARGET" || bad "/$P != $TARGET"; done
page=$(curl -s http://127.0.0.1/)
grep -q "js/main.js?v=$(stat -c %Y /var/www/html/js/main.js)" <<<"$page" && ok "page loads the new main.js (?v=mtime)" || bad "main.js ?v"
# Endpoint self-test BEFORE the watchdog starts: a heartbeat must refresh heartbeat.json and not touch layout.jsonl.
# The test file is removed again, so the watchdog only arms on a real heartbeat from the kiosk page.
n0=$(wc -l < /var/lib/dashboard/layout.jsonl 2>/dev/null || echo 0)
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d '{"reason":"heartbeat","how":"frame"}' http://127.0.0.1/php/layout-log.php)
[[ $code == 204 ]] && jq -e '.how == "frame"' /var/lib/dashboard/heartbeat.json >/dev/null 2>&1 && ok "heartbeat endpoint: 204, heartbeat.json written" || bad "heartbeat endpoint (HTTP $code)"
n1=$(wc -l < /var/lib/dashboard/layout.jsonl 2>/dev/null || echo 0)
(( n1 - n0 <= 1 )) && ok "layout.jsonl not used by the heartbeat ($n0 -> $n1 lines; the kiosk may add one)" || bad "layout.jsonl grew $n0 -> $n1"
rm -f /var/lib/dashboard/heartbeat.json
JU systemctl --user daemon-reload
JU systemctl --user enable --now dashboard-watchdog.service dashboard-kiosk-nightly.timer >/dev/null 2>&1
sleep 3
[[ $(JU systemctl --user is-active dashboard-watchdog.service) == active ]] && ok "dashboard-watchdog.service active" || bad "watchdog not active"
[[ $(JU systemctl --user is-enabled dashboard-watchdog.service) == enabled ]] && ok "watchdog enabled (starts at login)" || bad "watchdog not enabled"
nxt=$(JU systemctl --user show dashboard-kiosk-nightly.timer -p NextElapseUSecRealtime --value)
[[ $(JU systemctl --user is-active dashboard-kiosk-nightly.timer) == active && $nxt == *04:00:00* ]] && ok "nightly timer active, next: $nxt" || bad "nightly timer (next: '$nxt')"
journalctl -t dashboard-kiosk --since "-1 min" -o cat | grep -q "watchdog: started" && ok "watchdog logged its start under dashboard-kiosk" || bad "no watchdog start in the journal"
echo "RESULT: $([[ $fail -eq 0 ]] && echo PASS || echo FAIL)   (rollback: sudo bash $SRC/deploy/rollback-kiosk-watchdog.sh)"
echo "next: hard-reload the kiosk page so it loads the heartbeat code"
exit $fail
