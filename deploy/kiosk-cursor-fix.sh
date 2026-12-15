#!/bin/bash
# Item 12 fix: launcher starts `unclutter-xfixes --timeout 1` (1.5 has no --start-hidden); no unclutter-startup.
# Run ON the dashboard, after:  sudo apt purge unclutter-startup
#   sudo bash kiosk-cursor-fix.sh
# Installs ~/bin/dashboard-kiosk from the PINNED commit TARGET (git show). main.css is already live (== BASE, from
# the first kiosk-cursor.sh run) and is not touched.
# Rollback (all of item 12): sudo bash <repo>/deploy/rollback-kiosk-cursor.sh
set -uo pipefail
SRC=$(cd "$(dirname "$0")/.." && pwd); BASE=97f7061; TARGET=d81d9ae
TS=$(date +%Y%m%d-%H%M%S); BK=/home/jim/backups/kiosk-cursor-fix-$TS
CSS=var/www/html/css/main.css; LAU=home/jim/bin/dashboard-kiosk
die() { echo "ABORT: $*"; echo "RESULT: FAIL"; exit 1; }
[[ $EUID -eq 0 ]] || die "run with sudo"
command -v unclutter-xfixes >/dev/null || die "unclutter-xfixes not installed: sudo apt install --no-install-recommends unclutter-xfixes"
dpkg-query -W -f='${db:Status-Status}' unclutter-startup 2>/dev/null | grep -qx 'installed\|config-files' \
  && die "unclutter-startup is installed (second unclutter via Xsession): sudo apt purge unclutter-startup"
[[ ! -e /etc/X11/Xsession.d/90unclutter && ! -e /etc/default/unclutter ]] || die "unclutter-startup leftovers in /etc (purge it)"
OWNER=$(stat -c %U "$SRC"); REF=$(mktemp -d); trap 'rm -rf "$REF"' EXIT
show() { mkdir -p "$(dirname "$3")"; runuser -u "$OWNER" -- git -C "$SRC" show "$1:$2" > "$3" 2> "$REF/err" || die "git show $1:$2: $(head -2 "$REF/err")"; }
for P in $CSS $LAU; do show "$BASE" "$P" "$REF/base/$P"; done
show "$TARGET" "$LAU" "$REF/t/$LAU"; show "$TARGET" "$CSS" "$REF/t/$CSS"
cmp -s "$REF/base/$CSS" "$REF/t/$CSS" || die "internal: main.css differs between $BASE and $TARGET"
echo "installing from $TARGET ($(runuser -u "$OWNER" -- git -C "$SRC" log -1 --format=%s "$TARGET" | cut -c1-70))"
for P in $CSS $LAU; do cmp -s "$REF/base/$P" "/$P" || die "live /$P differs from $BASE (drift); nothing changed"; done
bash -n "$REF/t/$LAU" || die "launcher syntax"
install -d -m 700 -o jim -g jim "$BK"; cp -a "/$LAU" "$BK/"; echo "backup: $BK"
install -o jim -g jim -m 755 "$REF/t/$LAU" "/$LAU"
fail=0; ok() { echo "ok   $*"; }; bad() { echo "FAIL $*"; fail=1; }
cmp -s "$REF/t/$LAU" "/$LAU" && ok "/$LAU == $TARGET" || bad "/$LAU != $TARGET"
cmp -s "$REF/t/$CSS" "/$CSS" && ok "/$CSS == $TARGET (cursor:none, unchanged)" || bad "/$CSS"
ok "unclutter-startup not installed, no Xsession hook"
# start it in the running session exactly as the launcher does (the launcher does this at every login from now on)
pkill -u jim -f '^unclutter-xfixes( |$)'; sleep 0.5
runuser -u jim -- bash -c 'eval "$(/home/jim/bin/shot --env)"; unclutter-xfixes --timeout 1 --fork'; sleep 0.5
pids=$(pgrep -u jim -f '^unclutter-xfixes( |$)')
[[ $(wc -w <<<"$pids") == 1 ]] && ok "exactly one unclutter-xfixes: $(tr '\0' ' ' < /proc/$pids/cmdline)" || bad "unclutter-xfixes instances: '$pids'"
# evidence it hides: trace its X requests while the pointer moves, then stays still for 2 s.
# Expect ShowCursor (XFixes 138/30 = \x8a\x1e) on the motion, then HideCursor (138/29 = \x8a\x1d) about 1 s later.
if [[ -n $pids ]] && command -v strace >/dev/null; then
  timeout 4 strace -p "$pids" -xx -s 16 -e trace=writev -o "$REF/tr" 2>/dev/null & ST=$!; sleep 0.7
  runuser -u jim -- bash -c 'eval "$(/home/jim/bin/shot --env)"; xdotool mousemove 900 300; sleep 0.2; xdotool mousemove 1359 767'
  wait $ST
  grep -q '"\\x8a\\x1d' "$REF/tr" && ok "unclutter sent HideCursor after 1 s without motion" || bad "no HideCursor seen ($(grep -c writev "$REF/tr" 2>/dev/null) X requests traced)"
else
  echo "note: strace not available, HideCursor not traced"
fi
echo "next: reboot; the pointer must not show once the dashboard is up"
echo "RESULT: $([[ $fail -eq 0 ]] && echo PASS || echo FAIL)   (rollback: sudo bash $SRC/deploy/rollback-kiosk-cursor.sh)"
exit $fail
