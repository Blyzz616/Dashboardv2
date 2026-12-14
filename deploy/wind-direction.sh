#!/bin/bash
# Work item 4: fix "Undefined variable $wind_direction" (index.php). Run ON the dashboard: sudo bash wind-direction.sh
# Rollback: sudo install -o www-data -g www-data -m 644 /home/jim/backups/wind-direction-<TS>/index.php /var/www/html/index.php
set -uo pipefail
SRC=$(cd "$(dirname "$0")/.." && pwd); BASE=f386346; P=var/www/html/index.php
TS=$(date +%Y%m%d-%H%M%S); BK=/home/jim/backups/wind-direction-$TS
die() { echo "ABORT: $*"; echo "RESULT: FAIL"; exit 1; }
[[ $EUID -eq 0 ]] || die "run with sudo"
OWNER=$(stat -c %U "$SRC"); REF=$(mktemp -d); trap 'rm -rf "$REF"' EXIT
runuser -u "$OWNER" -- git -C "$SRC" show "$BASE:$P" > "$REF/f" 2> "$REF/err" || die "git show failed (not drift): $(head -2 "$REF/err")"
cmp -s "$REF/f" "/$P" || die "live /$P differs from $BASE (drift); nothing changed"
install -d -m 700 "$BK"
tar -czf "$BK/html-$TS.tar.gz" -C / var/www/html usr/local/bin/dashboard home/jim/bin && tar -tzf "$BK/html-$TS.tar.gz" >/dev/null || die "backup"
cp -a "/$P" "$BK/"; echo "backup: $BK"
php -l "$SRC/$P" >/dev/null || die "php -l"
install -o www-data -g www-data -m 644 "$SRC/$P" "/$P"

fail=0; ok() { echo "ok   $*"; }; bad() { echo "FAIL $*"; fail=1; }
ELOG=/var/log/apache2/error.log; L0=$(wc -l < $ELOG)
cmp -s "$SRC/$P" "/$P" && ok "index.php == repo" || bad "index.php != repo"
for i in 1 2 3; do page=$(curl -s -w '\n%{http_code}' http://127.0.0.1/); done
[[ ${page##*$'\n'} == 200 ]] && ok "/ -> 200" || bad "/ -> ${page##*$'\n'}"
dd=$(grep -oE 'id="wind-speed" data-direction="[^"]*"' <<<"$page" | grep -oE '"[0-9.]+"$|""$')
deg=$(cat /var/www/html/current/winddeg.txt 2>/dev/null)
[[ $dd == "\"$(jq -r '.wind_deg' /var/www/html/json/currently.json)\"" ]] && ok "data-direction=$dd (currently.json wind_deg; winddeg.txt=$deg)" || bad "data-direction=$dd"
sleep 1; n=$(tail -n +$((L0+1)) $ELOG | grep -c 'Undefined variable \$wind_direction')
[[ $n -eq 0 ]] && ok "3 renders, 0 \$wind_direction warnings" || bad "$n \$wind_direction warnings"
new=$(tail -n +$((L0+1)) $ELOG | grep -iE 'php (fatal|parse|warning|notice)')
[[ -z $new ]] && ok "no PHP warnings/errors at all" || { bad "PHP messages:"; echo "$new"; }
echo "RESULT: $([[ $fail -eq 0 ]] && echo PASS || echo FAIL)   (rollback: sudo install -o www-data -g www-data -m 644 $BK/index.php /$P)"
exit $fail
