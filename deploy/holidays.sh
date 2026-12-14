#!/bin/bash
# Work item 8: holiday markers (public set in repo, personal set in php/holidays.local.json, not in git).
# Run ON the dashboard: sudo bash holidays.sh      Rollback: sudo bash rollback-holidays.sh <backup dir>
# The personal file is taken from ~/dashboard-deploy/holidays.local.json (copied there outside git) and only
# installed if /var/www/html/php/holidays.local.json does not exist yet.
set -uo pipefail
SRC=$(cd "$(dirname "$0")/.." && pwd); BASE=4b5d827; WEB=/var/www/html
PERSONAL_SRC=$(dirname "$SRC")/holidays.local.json; PERSONAL=$WEB/php/holidays.local.json
CHANGED=(var/www/html/index.php var/www/html/css/main.css)
NEW=(var/www/html/php/holidays.php var/www/html/php/holidays.example.json etc/apache2/conf-available/dashboard-private.conf)
TS=$(date +%Y%m%d-%H%M%S); BK=/home/jim/backups/holidays-$TS
die() { echo "ABORT: $*"; echo "RESULT: FAIL"; exit 1; }
[[ $EUID -eq 0 ]] || die "run with sudo"
OWNER=$(stat -c %U "$SRC"); REF=$(mktemp -d); trap 'rm -rf "$REF"' EXIT
for p in "${CHANGED[@]}"; do
  runuser -u "$OWNER" -- git -C "$SRC" show "$BASE:$p" > "$REF/f" 2> "$REF/err" || die "git show $p failed (not drift): $(head -2 "$REF/err")"
  cmp -s "$REF/f" "/$p" || die "live /$p differs from $BASE (drift); nothing changed"
done
for p in "${NEW[@]}"; do [[ -e /$p ]] && die "/$p already exists"; done
[[ -e $PERSONAL || -s $PERSONAL_SRC ]] || die "no personal file: neither $PERSONAL nor $PERSONAL_SRC"

install -d -m 700 "$BK"
tar -czf "$BK/html-$TS.tar.gz" -C / var/www/html usr/local/bin/dashboard home/jim/bin etc/apache2 && tar -tzf "$BK/html-$TS.tar.gz" >/dev/null || die "backup"
for p in "${CHANGED[@]}"; do cp -a "/$p" "$BK/"; done; echo "backup: $BK"
php -l "$SRC/var/www/html/index.php" >/dev/null && php -l "$SRC/var/www/html/php/holidays.php" >/dev/null || die "php -l"
[[ -e $PERSONAL ]] || { php -r 'exit(is_array(json_decode(file_get_contents($argv[1]), true)) ? 0 : 1);' "$PERSONAL_SRC" || die "$PERSONAL_SRC is not valid JSON"; }

# install: Apache privacy rule first, so the personal file is never servable
install -o root -g root -m 644 "$SRC/etc/apache2/conf-available/dashboard-private.conf" /etc/apache2/conf-available/
a2enconf -q dashboard-private >/dev/null && apache2ctl configtest 2>&1 | grep -q 'Syntax OK' && systemctl reload apache2 || die "apache conf"
if [[ ! -e $PERSONAL ]]; then install -o jim -g www-data -m 640 "$PERSONAL_SRC" "$PERSONAL"; echo "installed personal holidays -> $PERSONAL"; else echo "kept existing $PERSONAL"; fi
install -o www-data -g www-data -m 644 "$SRC/var/www/html/php/holidays.php" "$SRC/var/www/html/php/holidays.example.json" $WEB/php/
for p in "${CHANGED[@]}"; do install -o www-data -g www-data -m 644 "$SRC/$p" "/$p"; done

fail=0; ok() { echo "ok   $*"; }; bad() { echo "FAIL $*"; fail=1; }
ELOG=/var/log/apache2/error.log; L0=$(wc -l < $ELOG); sleep 1
for p in "${CHANGED[@]}" "${NEW[@]}"; do cmp -s "$SRC/$p" "/$p" || bad "/$p != repo"; done; ok "installed files == repo"
[[ $(stat -c '%U:%G %a' $PERSONAL) == "jim:www-data 640" ]] && ok "holidays.local.json jim:www-data 640 (jim edits without sudo)" || bad "personal file perms: $(stat -c '%U:%G %a' $PERSONAL)"
chk=$(runuser -u www-data -- php $WEB/php/holidays.php --check 2>&1); [[ $? -eq 0 ]] && ok "as www-data: $chk" || bad "check: $chk"
for u in php/holidays.local.json php/config.local.php; do c=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1/$u"); [[ $c == 403 ]] && ok "$u over HTTP -> 403" || bad "$u over HTTP -> $c"; done
c=$(curl -s -o /dev/null -w '%{http_code}' -k --resolve dashboard.blyzz.com:443:127.0.0.1 https://dashboard.blyzz.com/php/holidays.local.json); [[ $c == 403 ]] && ok "personal file over HTTPS -> 403" || bad "HTTPS -> $c"
page=$(curl -s -w '\n%{http_code}' http://127.0.0.1/)
[[ ${page##*$'\n'} == 200 ]] && ok "/ -> 200" || bad "/ -> ${page##*$'\n'}"
# expected markers for today + the 7 forecast days, from the same code via CLI
want=$(cd $WEB && runuser -u www-data -- php -r 'date_default_timezone_set("America/Vancouver"); require "php/holidays.php"; $n = 0;
  foreach (array_merge([date("Y-m-d")], array_map(fn($i) => date("Y-m-d", json_decode(file_get_contents("daily/plus$i.json"), true)["dt"]), range(1, 7))) as $d)
    $n += min(2, count(holidays_on($d))); echo $n;')
got=$(grep -o "class='hol hol-" <<<"$page" | wc -l)
[[ $got == "$want" ]] && ok "$got holiday marker(s) on the page for today + 7 days (expected $want)" || bad "markers on page $got, expected $want"
grep -q "class='daydate'" <<<"$page" && ! grep -q 'Error:' <<<"$page" && ok "forecast intact" || bad "forecast broken"
# Ignore Apache's AH01630 "client denied" lines for the paths this script probes on purpose (the 403 checks above)
PROBED='AH01630: client denied by server configuration: /var/www/html/php/(holidays\.local\.json|config\.local\.php)'
new=$(tail -n +$((L0+1)) $ELOG | grep -vE "$PROBED" | grep -iE 'php (fatal|parse|warning|notice)|holidays.local.json')
[[ -z $new ]] && ok "no PHP warnings / holiday-file errors" || { bad "messages:"; echo "$new"; }
echo "RESULT: $([[ $fail -eq 0 ]] && echo PASS || echo FAIL)   (rollback: sudo bash $SRC/deploy/rollback-holidays.sh $BK)"
exit $fail
