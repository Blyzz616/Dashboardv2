#!/bin/bash
# Item 11: moon chevron 2x. Run ON the dashboard: sudo bash moon-chevron-size.sh
# Installs from the PINNED commit TARGET (git show), never the working tree. Live files must equal BASE (= flare, live).
# Rollback: sudo bash <repo>/deploy/rollback-moon-chevron-size.sh   (re-installs BASE's files, also pinned)
set -uo pipefail
SRC=$(cd "$(dirname "$0")/.." && pwd); BASE=2f56011; TARGET=67d1252
TS=$(date +%Y%m%d-%H%M%S); BK=/home/jim/backups/moon-chevron-size-$TS
FILES=(var/www/html/js/moon.js var/www/html/css/main.css)
die() { echo "ABORT: $*"; echo "RESULT: FAIL"; exit 1; }
[[ $EUID -eq 0 ]] || die "run with sudo"
OWNER=$(stat -c %U "$SRC"); REF=$(mktemp -d); trap 'rm -rf "$REF"' EXIT
show() { mkdir -p "$(dirname "$3")"; runuser -u "$OWNER" -- git -C "$SRC" show "$1:$2" > "$3" 2> "$REF/err" || die "git show $1:$2: $(head -2 "$REF/err")"; }
for P in "${FILES[@]}"; do show "$BASE" "$P" "$REF/base/$P"; show "$TARGET" "$P" "$REF/t/$P"; done
echo "installing from $TARGET ($(runuser -u "$OWNER" -- git -C "$SRC" log -1 --format=%s "$TARGET" | cut -c1-70))"
for P in "${FILES[@]}"; do cmp -s "$REF/base/$P" "/$P" || die "live /$P differs from $BASE (drift); nothing changed"; done
install -d -m 700 -o jim -g jim "$BK"
tar -czf "$BK/html-$TS.tar.gz" -C / var/www/html usr/local/bin/dashboard && tar -tzf "$BK/html-$TS.tar.gz" >/dev/null || die "backup"
for P in "${FILES[@]}"; do cp -a "/$P" "$BK/"; done; echo "backup: $BK"
for P in "${FILES[@]}"; do install -o www-data -g www-data -m 644 "$REF/t/$P" "/$P"; done
fail=0; ok() { echo "ok   $*"; }; bad() { echo "FAIL $*"; fail=1; }
for P in "${FILES[@]}"; do cmp -s "$REF/t/$P" "/$P" && ok "/$P == $TARGET" || bad "/$P != $TARGET"; done
page=$(curl -s http://127.0.0.1/)
grep -q "js/moon.js?v=$(stat -c %Y /var/www/html/js/moon.js)" <<<"$page" && ok "page loads the new moon.js (?v=mtime)" || bad "moon.js ?v"
grep -q "css/main.css?v=$(stat -c %Y /var/www/html/css/main.css)" <<<"$page" && ok "page loads the new main.css (?v=mtime)" || bad "main.css ?v"
curl -s http://127.0.0.1/js/moon.js | grep -q 'const CHEV_SCALE = 2;' && ok "served moon.js: CHEV_SCALE = 2" || bad "served moon.js"
curl -s http://127.0.0.1/css/main.css | grep -q 'stroke-width: 2.4' && ok "served main.css: chevron stroke 2.4" || bad "served main.css"
echo "RESULT: $([[ $fail -eq 0 ]] && echo PASS || echo FAIL)   (rollback: sudo bash $SRC/deploy/rollback-moon-chevron-size.sh)"
exit $fail
