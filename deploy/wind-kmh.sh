#!/bin/bash
# Work item 5: wind speed shown in km/h (0 decimals). Run ON the dashboard: sudo bash wind-kmh.sh
# Rollback: sudo install -o www-data -g www-data -m 644 /home/jim/backups/wind-kmh-<TS>/index.php /var/www/html/index.php
set -uo pipefail
SRC=$(cd "$(dirname "$0")/.." && pwd); BASE=49d74e2; P=var/www/html/index.php
TS=$(date +%Y%m%d-%H%M%S); BK=/home/jim/backups/wind-kmh-$TS
die() { echo "ABORT: $*"; echo "RESULT: FAIL"; exit 1; }
[[ $EUID -eq 0 ]] || die "run with sudo"
OWNER=$(stat -c %U "$SRC"); REF=$(mktemp -d); trap 'rm -rf "$REF"' EXIT
for f in $P var/www/html/js/main.js; do
  runuser -u "$OWNER" -- git -C "$SRC" show "$BASE:$f" > "$REF/f" 2> "$REF/err" || die "git show failed (not drift): $(head -2 "$REF/err")"
  cmp -s "$REF/f" "/$f" || die "live /$f differs from $BASE (drift); nothing changed"
done
cmp -s "$SRC/var/www/html/js/main.js" /var/www/html/js/main.js || die "main.js in this checkout differs from live (wiggle code must stay identical)"
install -d -m 700 "$BK"
tar -czf "$BK/html-$TS.tar.gz" -C / var/www/html usr/local/bin/dashboard home/jim/bin && tar -tzf "$BK/html-$TS.tar.gz" >/dev/null || die "backup"
cp -a "/$P" "$BK/"; echo "backup: $BK"
php -l "$SRC/$P" >/dev/null || die "php -l"
install -o www-data -g www-data -m 644 "$SRC/$P" "/$P"

fail=0; ok() { echo "ok   $*"; }; bad() { echo "FAIL $*"; fail=1; }
ELOG=/var/log/apache2/error.log; L0=$(wc -l < $ELOG)
cmp -s "$SRC/$P" "/$P" && ok "index.php == repo" || bad "index.php != repo"
page=$(curl -s -w '\n%{http_code}' http://127.0.0.1/)
[[ ${page##*$'\n'} == 200 ]] && ok "/ -> 200" || bad "/ -> ${page##*$'\n'}"
ms=$(jq -r '.wind_speed' /var/www/html/json/currently.json)
want=$(php -r 'echo number_format((float) $argv[1] * 3.6, 0);' "$ms")
got=$(grep -oE 'id="wind-speed"[^>]*>[^<]*</span> km/h' <<<"$page" | sed -E 's/.*>([^<]*)<\/span> km\/h/\1/')
[[ $got == "$want" ]] && ok "shows $got km/h (currently.json $ms m/s x 3.6, 0 decimals)" || bad "shows '$got', expected '$want' km/h"
grep -q ' m/s' <<<"$page" && bad "page still shows m/s" || ok "no m/s left on the page"
cmp -s "$SRC/var/www/html/js/main.js" /var/www/html/js/main.js && ok "main.js unchanged: wiggle = max(0.5, 2 - windspd.txt[m/s] x 0.1) s, as before" || bad "main.js changed"
new=$(tail -n +$((L0+1)) $ELOG | grep -iE 'php (fatal|parse|warning|notice)')
[[ -z $new ]] && ok "no PHP warnings/errors" || { bad "PHP messages:"; echo "$new"; }
echo "RESULT: $([[ $fail -eq 0 ]] && echo PASS || echo FAIL)   (rollback: sudo install -o www-data -g www-data -m 644 $BK/index.php /$P)"
exit $fail
