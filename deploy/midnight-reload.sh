#!/bin/bash
# Midnight reload: main.js reloads the page at 00:06 local so PHP-rendered date header / holiday markers /
# forecast day names roll over. Run ON the dashboard: sudo bash midnight-reload.sh
# Rollback: sudo install -o www-data -g www-data -m 644 /home/jim/backups/midnight-reload-<TS>/main.js /var/www/html/js/main.js
set -uo pipefail
SRC=$(cd "$(dirname "$0")/.." && pwd); BASE=8753501; P=var/www/html/js/main.js
TS=$(date +%Y%m%d-%H%M%S); BK=/home/jim/backups/midnight-reload-$TS
die() { echo "ABORT: $*"; echo "RESULT: FAIL"; exit 1; }
[[ $EUID -eq 0 ]] || die "run with sudo"
OWNER=$(stat -c %U "$SRC"); REF=$(mktemp -d); trap 'rm -rf "$REF"' EXIT
runuser -u "$OWNER" -- git -C "$SRC" show "$BASE:$P" > "$REF/f" 2> "$REF/err" || die "git show failed (not drift): $(head -2 "$REF/err")"
cmp -s "$REF/f" "/$P" || die "live /$P differs from $BASE (drift); nothing changed"
diff "$REF/f" "$SRC/$P" | grep -q '^<' && die "main.js change must be additions only"
install -d -m 700 "$BK"
tar -czf "$BK/html-$TS.tar.gz" -C / var/www/html usr/local/bin/dashboard home/jim/bin && tar -tzf "$BK/html-$TS.tar.gz" >/dev/null || die "backup"
cp -a "/$P" "$BK/"; echo "backup: $BK"
install -o www-data -g www-data -m 644 "$SRC/$P" "/$P"
fail=0; ok() { echo "ok   $*"; }; bad() { echo "FAIL $*"; fail=1; }
cmp -s "$SRC/$P" "/$P" && ok "main.js == repo" || bad "main.js != repo"
page=$(curl -s http://127.0.0.1/)
grep -q "js/main.js?v=$(stat -c %Y /$P)" <<<"$page" && ok "page references the new main.js (?v=mtime)" || bad "?v not updated"
curl -s "http://127.0.0.1/js/main.js" | grep -q 'scheduleMidnightReload();' && ok "served main.js schedules the 00:06 reload" || bad "served main.js lacks the reload"
echo "RESULT: $([[ $fail -eq 0 ]] && echo PASS || echo FAIL)   (rollback: sudo install -o www-data -g www-data -m 644 $BK/main.js /$P)"
exit $fail
