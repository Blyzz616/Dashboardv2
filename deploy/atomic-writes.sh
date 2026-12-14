#!/bin/bash
# call.sh writes every web-visible output atomically (temp in same dir + mv); index.php renders a missing/invalid
# plusN.json as "—" in the same layout; plus 6b (first-paint km/h from windspd.txt).
# Run ON the dashboard: sudo bash atomic-writes.sh      Rollback: sudo bash rollback-atomic-writes.sh <backup dir>
set -uo pipefail
SRC=$(cd "$(dirname "$0")/.." && pwd); BASE=62a20df
BIN=/usr/local/bin/dashboard; WEB=/var/www/html
FILES=(usr/local/bin/dashboard/call.sh usr/local/bin/dashboard/graphs/graph.plot var/www/html/index.php)
TS=$(date +%Y%m%d-%H%M%S); BK=/home/jim/backups/atomic-writes-$TS
die() { echo "ABORT: $*"; echo "RESULT: FAIL"; exit 1; }
[[ $EUID -eq 0 ]] || die "run with sudo"
OWNER=$(stat -c %U "$SRC"); REF=$(mktemp -d); trap 'rm -rf "$REF"' EXIT
for p in "${FILES[@]}" var/www/html/js/main.js; do
  runuser -u "$OWNER" -- git -C "$SRC" show "$BASE:$p" > "$REF/f" 2> "$REF/err" || die "git show $p failed (not drift): $(head -2 "$REF/err")"
  cmp -s "$REF/f" "/$p" || die "live /$p differs from $BASE (drift); nothing changed"
done
cmp -s "$SRC/var/www/html/js/main.js" $WEB/js/main.js || die "main.js must be unchanged"

install -d -m 700 "$BK"
tar -czf "$BK/html-$TS.tar.gz" -C / var/www/html usr/local/bin/dashboard home/jim/bin && tar -tzf "$BK/html-$TS.tar.gz" >/dev/null || die "backup"
for p in "${FILES[@]}"; do cp -a "/$p" "$BK/"; done; echo "backup: $BK"
bash -n "$SRC/usr/local/bin/dashboard/call.sh" || die "bash -n call.sh"
php -l "$SRC/var/www/html/index.php" >/dev/null || die "php -l index.php"
# owners/modes of the outputs before, to prove publish() keeps them
OUTS=$(cd $WEB && ls json/currently.json json/hourly.json json/daily.json current/*.txt 48h/temp.* daily/plus*.json img/forecast.svg 2>/dev/null)
(cd $WEB && stat -c '%n %U:%G %a' $OUTS) > "$BK/owners.before"

# install: call.sh first, then graph.plot (see header of call.sh change), then index.php
install -o root -g root -m 754 "$SRC/usr/local/bin/dashboard/call.sh" $BIN/call.sh
install -o root -g root -m 644 "$SRC/usr/local/bin/dashboard/graphs/graph.plot" $BIN/graphs/graph.plot
install -o www-data -g www-data -m 644 "$SRC/var/www/html/index.php" $WEB/index.php

fail=0; ok() { echo "ok   $*"; }; bad() { echo "FAIL $*"; fail=1; }
ELOG=/var/log/apache2/error.log; L0=$(wc -l < $ELOG)
for p in "${FILES[@]}"; do cmp -s "$SRC/$p" "/$p" || bad "/$p != repo"; done; ok "installed files == repo"
t0=$(date +%s); sleep 1
timeout 90 bash $BIN/call.sh >/dev/null 2>"$BK/call.stderr"; rc=$?
[[ $rc -eq 0 ]] && ok "call.sh rc=0 ($(grep -vc '^\s*$' "$BK/call.stderr") stderr lines)" || bad "call.sh rc=$rc: $(head -3 "$BK/call.stderr")"
stale=$(cd $WEB && for f in $OUTS; do [[ ! -e $f || $(stat -c %Y $f) -ge $t0 ]] || echo $f; done)   # alerts.txt may be removed by design
[[ -z $stale ]] && ok "all $(wc -w <<<"$OUTS") outputs rewritten by this run" || bad "not rewritten: $stale"
bad_json=$(cd $WEB && for f in json/*.json daily/plus*.json; do jq -e . $f >/dev/null 2>&1 || echo $f; done)
[[ -z $bad_json ]] && ok "all JSON outputs valid" || bad "invalid JSON: $bad_json"
jq -e '.icon and .weather and .wind_speed' $WEB/json/currently.json >/dev/null && ok "currently.json complete (icon, weather, wind_speed)" || bad "currently.json incomplete"
xmlstarlet val -q -w $WEB/img/forecast.svg && ok "forecast.svg valid ($(stat -c %s $WEB/img/forecast.svg) bytes)" || bad "forecast.svg invalid"
left=$(find $WEB/json $WEB/current $WEB/48h $WEB/daily $WEB/img -maxdepth 1 -name '.*' 2>/dev/null)
[[ -z $left ]] && ok "no temp files left" || bad "temp leftovers: $left"
(cd $WEB && stat -c '%n %U:%G %a' $OUTS) > "$BK/owners.after"
diff -q "$BK/owners.before" "$BK/owners.after" >/dev/null && ok "owners/modes of all outputs unchanged" || { bad "owners/modes changed:"; diff "$BK/owners.before" "$BK/owners.after"; }
page=$(curl -s -w '\n%{http_code}' http://127.0.0.1/)
[[ ${page##*$'\n'} == 200 ]] && ok "/ -> 200" || bad "/ -> ${page##*$'\n'}"
[[ $(grep -o "class='day-container" <<<"$page" | wc -l) -eq 7 ]] && ! grep -q 'Error:' <<<"$page" && ok "7 forecast days, no error strings" || bad "forecast days/errors"
want=$(php -r 'echo number_format((float) trim(file_get_contents("/var/www/html/current/windspd.txt")) * 3.6, 0);')
got=$(grep -oE 'id="wind-speed"[^>]*>[^<]*</span> km/h' <<<"$page" | sed -E 's/.*>([^<]*)<\/span> km\/h/\1/')
[[ $got == "$want" ]] && ok "first paint $got km/h = windspd.txt x 3.6 (6b)" || bad "first paint '$got' vs '$want'"
new=$(tail -n +$((L0+1)) $ELOG | grep -iE 'php (fatal|parse|warning|notice)')
[[ -z $new ]] && ok "no PHP warnings/errors" || { bad "PHP messages:"; echo "$new"; }
echo "RESULT: $([[ $fail -eq 0 ]] && echo PASS || echo FAIL)   (rollback: sudo bash $SRC/deploy/rollback-atomic-writes.sh $BK)"
exit $fail
