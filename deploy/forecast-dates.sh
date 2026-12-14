#!/bin/bash
# Work item 6: date under each 7-day forecast day name + JS keeps the km/h text in step with the vane.
# Run ON the dashboard: sudo bash forecast-dates.sh
# Rollback: sudo bash -c 'cd /home/jim/backups/forecast-dates-<TS> && install -o www-data -g www-data -m 644 index.php /var/www/html/ && install -o www-data -g www-data -m 644 main.js /var/www/html/js/ && install -o www-data -g www-data -m 644 main.css /var/www/html/css/'
set -uo pipefail
SRC=$(cd "$(dirname "$0")/.." && pwd); BASE=29656e8
FILES=(var/www/html/index.php var/www/html/js/main.js var/www/html/css/main.css)
TS=$(date +%Y%m%d-%H%M%S); BK=/home/jim/backups/forecast-dates-$TS
die() { echo "ABORT: $*"; echo "RESULT: FAIL"; exit 1; }
[[ $EUID -eq 0 ]] || die "run with sudo"
OWNER=$(stat -c %U "$SRC"); REF=$(mktemp -d); trap 'rm -rf "$REF"' EXIT
for p in "${FILES[@]}"; do
  runuser -u "$OWNER" -- git -C "$SRC" show "$BASE:$p" > "$REF/$(basename $p)" 2> "$REF/err" || die "git show $p failed (not drift): $(head -2 "$REF/err")"
  cmp -s "$REF/$(basename $p)" "/$p" || die "live /$p differs from $BASE (drift); nothing changed"
done
# main.js may only GAIN lines (the speed-text update); every existing line, incl. the wiggle code, must stay
diff "$REF/main.js" "$SRC/var/www/html/js/main.js" | grep -q '^<' && die "main.js change removes/edits existing lines"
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
for i in 1 2 3 4 5 6 7; do
  dt=$(jq -r .dt /var/www/html/daily/plus$i.json); icon=$(jq -r .icon /var/www/html/daily/plus$i.json)
  want_day=$(TZ=America/Vancouver date -d @$dt +%a); want_date=$(TZ=America/Vancouver date -d @$dt '+%b %-d')
  got_day=$(grep -oE "id='dayname-plus$i' class='dayname'>[^<]*" <<<"$page" | sed 's/.*>//')
  got_date=$(grep -oE "id='daydate-plus$i' class='daydate'>[^<]*" <<<"$page" | sed 's/.*>//')
  grep -q "id='condition-plus$i' class='condition'><img src='img/weather/icon/$icon.svg' width='32' height='32'>" <<<"$page" || bad "plus$i icon markup changed"
  [[ $got_day == "$want_day" && $got_date == "$want_date" ]] || bad "plus$i: '$got_day / $got_date', expected '$want_day / $want_date'"
  line+="$got_day $got_date | "
done; ok "7 days: ${line% | }"
ok "icon markup unchanged for all 7 days"
for u in js/main.js css/main.css; do grep -q "$u?v=$(stat -c %Y /var/www/html/$u)" <<<"$page" && ok "$u cache-busted (?v=mtime)" || bad "$u ?v= not updated"; done
new=$(tail -n +$((L0+1)) $ELOG | grep -iE 'php (fatal|parse|warning|notice)')
[[ -z $new ]] && ok "no PHP warnings/errors" || { bad "PHP messages:"; echo "$new"; }
echo "RESULT: $([[ $fail -eq 0 ]] && echo PASS || echo FAIL)   (backup for rollback: $BK)"
exit $fail
