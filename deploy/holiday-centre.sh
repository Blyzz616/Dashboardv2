#!/bin/bash
# Holiday markers: keep dates centred (CSS only). Run ON the dashboard: sudo bash holiday-centre.sh
# Rollback: sudo install -o www-data -g www-data -m 644 /home/jim/backups/holiday-centre-<TS>/main.css /var/www/html/css/main.css
set -uo pipefail
SRC=$(cd "$(dirname "$0")/.." && pwd); BASE=9fdee04; P=var/www/html/css/main.css
TS=$(date +%Y%m%d-%H%M%S); BK=/home/jim/backups/holiday-centre-$TS
die() { echo "ABORT: $*"; echo "RESULT: FAIL"; exit 1; }
[[ $EUID -eq 0 ]] || die "run with sudo"
OWNER=$(stat -c %U "$SRC"); REF=$(mktemp -d); trap 'rm -rf "$REF"' EXIT
runuser -u "$OWNER" -- git -C "$SRC" show "$BASE:$P" > "$REF/f" 2> "$REF/err" || die "git show failed (not drift): $(head -2 "$REF/err")"
cmp -s "$REF/f" "/$P" || die "live /$P differs from $BASE (drift); nothing changed"
:   # CSS rule edited in place (one line)
install -d -m 700 "$BK"
tar -czf "$BK/html-$TS.tar.gz" -C / var/www/html usr/local/bin/dashboard home/jim/bin && tar -tzf "$BK/html-$TS.tar.gz" >/dev/null || die "backup"
cp -a "/$P" "$BK/"; echo "backup: $BK"
install -o www-data -g www-data -m 644 "$SRC/$P" "/$P"
fail=0; ok() { echo "ok   $*"; }; bad() { echo "FAIL $*"; fail=1; }
cmp -s "$SRC/$P" "/$P" && ok "main.css == repo" || bad "main.css != repo"
page=$(curl -s http://127.0.0.1/)
grep -q "css/main.css?v=$(stat -c %Y /$P)" <<<"$page" && ok "page references the new main.css (?v=mtime)" || bad "?v not updated"
curl -s "http://127.0.0.1/css/main.css" | grep -q "hol-markers { display: inline-block; width: 0;" && ok "served main.css has the zero-width marker rule" || bad "served main.css lacks the rule"
echo "RESULT: $([[ $fail -eq 0 ]] && echo PASS || echo FAIL)   (rollback: sudo install -o www-data -g www-data -m 644 $BK/main.css /$P)"
exit $fail
