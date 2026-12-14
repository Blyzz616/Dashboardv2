#!/bin/bash
# Work item 6b: first-paint km/h text from windspd.txt (same source as the wiggle + JS refresh).
# Run ON the dashboard: sudo bash kmh-first-paint.sh
# Rollback: sudo bash -c 'cd /home/jim/backups/kmh-first-paint-<TS> && install -o www-data -g www-data -m 644 index.php /var/www/html/ && install -o www-data -g www-data -m 644 main.js /var/www/html/js/ && install -o www-data -g www-data -m 644 main.css /var/www/html/css/'
set -uo pipefail
SRC=$(cd "$(dirname "$0")/.." && pwd); BASE=62a20df
FILES=(var/www/html/index.php var/www/html/js/main.js var/www/html/css/main.css)
TS=$(date +%Y%m%d-%H%M%S); BK=/home/jim/backups/kmh-first-paint-$TS
die() { echo "ABORT: $*"; echo "RESULT: FAIL"; exit 1; }
[[ $EUID -eq 0 ]] || die "run with sudo"
OWNER=$(stat -c %U "$SRC"); REF=$(mktemp -d); trap 'rm -rf "$REF"' EXIT
for p in "${FILES[@]}"; do
  runuser -u "$OWNER" -- git -C "$SRC" show "$BASE:$p" > "$REF/$(basename $p)" 2> "$REF/err" || die "git show $p failed (not drift): $(head -2 "$REF/err")"
  cmp -s "$REF/$(basename $p)" "/$p" || die "live /$p differs from $BASE (drift); nothing changed"
done
cmp -s "$REF/main.js" "$SRC/var/www/html/js/main.js" || die "main.js must be unchanged in 6b"
install -d -m 700 "$BK"
tar -czf "$BK/html-$TS.tar.gz" -C / var/www/html usr/local/bin/dashboard home/jim/bin && tar -tzf "$BK/html-$TS.tar.gz" >/dev/null || die "backup"
for p in "${FILES[@]}"; do cp -a "/$p" "$BK/"; done; echo "backup: $BK"
php -l "$SRC/var/www/html/index.php" >/dev/null || die "php -l"
for p in "${FILES[@]}"; do install -o www-data -g www-data -m 644 "$SRC/$p" "/$p"; done

fail=0; ok() { echo "ok   $*"; }; bad() { echo "FAIL $*"; fail=1; }
ELOG=/var/log/apache2/error.log; L0=$(wc -l < $ELOG)
for p in "${FILES[@]}"; do cmp -s "$SRC/$p" "/$p" || bad "/$p != repo"; done; ok "installed files == repo"
page=$(curl -s -w '\n%{http_code}' http://127.0.0.1/)
[[ ${page##*$'\n'} == 200 ]] && ok "/ -> 200" || bad "/ -> ${page##*$'\n'}"
want=$(php -r 'echo number_format((float) trim(file_get_contents("/var/www/html/current/windspd.txt")) * 3.6, 0);')
got=$(grep -oE 'id="wind-speed"[^>]*>[^<]*</span> km/h' <<<"$page" | sed -E 's/.*>([^<]*)<\/span> km\/h/\1/')
[[ $got == "$want" ]] && ok "first paint shows $got km/h = windspd.txt $(cat /var/www/html/current/windspd.txt) m/s x 3.6 (what the JS refresh writes)" || bad "first paint '$got', expected '$want'"
grep -c "class='daydate'" <<<"$page" | grep -qx 7 && ok "7 forecast dates still present" || bad "forecast dates missing"
for u in js/main.js css/main.css; do grep -q "$u?v=$(stat -c %Y /var/www/html/$u)" <<<"$page" && ok "$u cache-busted (?v=mtime)" || bad "$u ?v= not updated"; done
new=$(tail -n +$((L0+1)) $ELOG | grep -iE 'php (fatal|parse|warning|notice)')
[[ -z $new ]] && ok "no PHP warnings/errors" || { bad "PHP messages:"; echo "$new"; }
echo "RESULT: $([[ $fail -eq 0 ]] && echo PASS || echo FAIL)   (backup for rollback: $BK)"
exit $fail
