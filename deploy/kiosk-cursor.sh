#!/bin/bash
# Item 12: hide the mouse pointer. Run ON the dashboard: sudo bash kiosk-cursor.sh
# Needs: item 11 deployed (live main.css == BASE) and the package:  sudo apt install unclutter-xfixes
# Installs from the PINNED commit TARGET (git show). Starts unclutter-xfixes in the running session too.
# Rollback: sudo bash <repo>/deploy/rollback-kiosk-cursor.sh   (package: sudo apt remove unclutter-xfixes)
set -uo pipefail
SRC=$(cd "$(dirname "$0")/.." && pwd); BASE=67d1252; TARGET=97f7061
TS=$(date +%Y%m%d-%H%M%S); BK=/home/jim/backups/kiosk-cursor-$TS
CSS=var/www/html/css/main.css; LAU=home/jim/bin/dashboard-kiosk
die() { echo "ABORT: $*"; echo "RESULT: FAIL"; exit 1; }
[[ $EUID -eq 0 ]] || die "run with sudo"
command -v unclutter-xfixes >/dev/null || die "unclutter-xfixes not installed: sudo apt install unclutter-xfixes"
OWNER=$(stat -c %U "$SRC"); REF=$(mktemp -d); trap 'rm -rf "$REF"' EXIT
show() { mkdir -p "$(dirname "$3")"; runuser -u "$OWNER" -- git -C "$SRC" show "$1:$2" > "$3" 2> "$REF/err" || die "git show $1:$2: $(head -2 "$REF/err")"; }
for P in $CSS $LAU; do show "$BASE" "$P" "$REF/base/$P"; show "$TARGET" "$P" "$REF/t/$P"; done
show "$TARGET" tools/cursor_check.py "$REF/t/cursor_check.py"
echo "installing from $TARGET ($(runuser -u "$OWNER" -- git -C "$SRC" log -1 --format=%s "$TARGET" | cut -c1-70))"
cmp -s "$REF/base/$CSS" "/$CSS" || die "live /$CSS differs from $BASE (item 11 not deployed, or drift); nothing changed"
cmp -s "$REF/base/$LAU" "/$LAU" || die "live /$LAU differs from $BASE (drift); nothing changed"
bash -n "$REF/t/$LAU" || die "launcher syntax"
install -d -m 700 -o jim -g jim "$BK"
tar -czf "$BK/html-$TS.tar.gz" -C / var/www/html usr/local/bin/dashboard && tar -tzf "$BK/html-$TS.tar.gz" >/dev/null || die "backup"
cp -a "/$CSS" "/$LAU" "$BK/"; echo "backup: $BK"
install -o www-data -g www-data -m 644 "$REF/t/$CSS" "/$CSS"
install -o jim -g jim -m 755 "$REF/t/$LAU" "/$LAU"
fail=0; ok() { echo "ok   $*"; }; bad() { echo "FAIL $*"; fail=1; }
for P in $CSS $LAU; do cmp -s "$REF/t/$P" "/$P" && ok "/$P == $TARGET" || bad "/$P != $TARGET"; done
page=$(curl -s http://127.0.0.1/)
grep -q "css/main.css?v=$(stat -c %Y /$CSS)" <<<"$page" && ok "page loads the new main.css (?v=mtime)" || bad "main.css ?v"
curl -s http://127.0.0.1/css/main.css | grep -q 'cursor: none !important' && ok "served main.css hides the cursor" || bad "served main.css lacks cursor:none"
# start unclutter in the running session now (the launcher starts it at every login from now on)
cp "$REF/t/cursor_check.py" "$REF/cc.py"; chmod 644 "$REF/cc.py"; chmod 755 "$REF"
runuser -u jim -- bash -c 'eval "$(/home/jim/bin/shot --env)"; pgrep -u jim -f "^unclutter-xfixes( |\$)" >/dev/null || unclutter-xfixes --timeout 1 --jitter 2 --start-hidden --fork'
sleep 1
pgrep -u jim -f '^unclutter-xfixes( |$)' >/dev/null && ok "unclutter-xfixes running in jim's session (pid $(pgrep -u jim -f '^unclutter-xfixes( |$)' | head -1))" || bad "unclutter-xfixes not running"
# reload the page, then move the pointer 1 px over it: the page cursor must be blank
out=$(runuser -u jim -- bash -c 'eval "$(/home/jim/bin/shot --env)"
  xdotool search --name "Dashboard — Mozilla Firefox" windowactivate --sync key ctrl+shift+r; sleep 10
  xdotool mousemove 680 384; sleep 0.5; xdotool mousemove 681 384; sleep 1; python3 -I '"$REF/cc.py"'; echo "rc=$?"')
grep -q 'rc=0' <<<"$out" && ok "pointer over the reloaded page: $(head -1 <<<"$out")" || bad "pointer over the page: $(tr '\n' ' ' <<<"$out")"
runuser -u jim -- bash -c 'eval "$(/home/jim/bin/shot --env)"; xdotool mousemove 1359 767'   # park it in the corner
echo "next: reboot and look at the screen (pointer must not show at any point after the desktop appears)"
echo "RESULT: $([[ $fail -eq 0 ]] && echo PASS || echo FAIL)   (rollback: sudo bash $SRC/deploy/rollback-kiosk-cursor.sh)"
exit $fail
