#!/bin/bash
# 7-day forecast JS refresh, description from current.weather, alerts every 5 min (call.sh, index.php, main.js).
# Run ON the dashboard:  sudo bash forecast-refresh.sh
# Installs from the PINNED commit TARGET (git show), never the working tree. Live files must equal BASE.
# Rollback: sudo bash <repo>/deploy/rollback-forecast-refresh.sh   (re-installs BASE's files, also pinned)
set -uo pipefail
SRC=$(cd "$(dirname "$0")/.." && pwd); BASE=ea19bb0; TARGET=339abec
TS=$(date +%Y%m%d-%H%M%S); BK=/home/jim/backups/forecast-refresh-$TS
CALL=usr/local/bin/dashboard/call.sh
FILES=($CALL var/www/html/index.php var/www/html/js/main.js)
die() { echo "ABORT: $*"; echo "RESULT: FAIL"; exit 1; }
[[ $EUID -eq 0 ]] || die "run with sudo"
OWNER=$(stat -c %U "$SRC"); REF=$(mktemp -d); trap 'rm -rf "$REF"' EXIT
show() { mkdir -p "$(dirname "$3")"; runuser -u "$OWNER" -- git -C "$SRC" show "$1:$2" > "$3" 2> "$REF/err" || die "git show $1:$2: $(head -2 "$REF/err")"; }
for P in "${FILES[@]}"; do show "$BASE" "$P" "$REF/base/$P"; show "$TARGET" "$P" "$REF/t/$P"; done
echo "installing from $TARGET ($(runuser -u "$OWNER" -- git -C "$SRC" log -1 --format=%s "$TARGET" | cut -c1-70))"
for P in "${FILES[@]}"; do cmp -s "$REF/base/$P" "/$P" || die "live /$P differs from $BASE (drift); nothing changed"; done
bash -n "$REF/t/$CALL" || die "call.sh syntax"
php -l "$REF/t/var/www/html/index.php" >/dev/null || die "index.php syntax"
install -d -m 700 -o jim -g jim "$BK"
tar -czf "$BK/html-$TS.tar.gz" -C / var/www/html usr/local/bin/dashboard && tar -tzf "$BK/html-$TS.tar.gz" >/dev/null || die "backup"
for P in "${FILES[@]}"; do cp -a "/$P" "$BK/"; done; echo "backup: $BK"
# call.sh first (cron may run it any minute), then the page files
install -o root -g root -m 754 "$REF/t/$CALL" "/$CALL"
for P in var/www/html/index.php var/www/html/js/main.js; do install -o www-data -g www-data -m 644 "$REF/t/$P" "/$P"; done
fail=0; ok() { echo "ok   $*"; }; bad() { echo "FAIL $*"; fail=1; }
for P in "${FILES[@]}"; do cmp -s "$REF/t/$P" "/$P" && ok "/$P == $TARGET" || bad "/$P != $TARGET"; done
timeout 90 bash "/$CALL" >/dev/null 2>"$BK/call.stderr"; rc=$?
[[ $rc -eq 0 ]] && ok "call.sh rc=0" || bad "call.sh rc=$rc: $(head -3 "$BK/call.stderr")"
want=$(jq -r '.current.weather[0].description // empty' /var/www/html/json/full.json | sed 's/.*/\u&/')
got=$(jq -r '.weather' /var/www/html/json/currently.json)
[[ -n $want && $got == "$want" ]] && ok "description \"$got\" == current.weather[0]" || bad "description \"$got\" != \"$want\""
curl -s -o "$REF/page.html" http://127.0.0.1/
n=$(grep -o "class='day-container[^']*' data-date='[0-9-]*'" "$REF/page.html" | wc -l)
[[ $n -eq 7 ]] && ok "page has data-date on all 7 days" || bad "data-date on $n of 7 days"
grep -q "js/main.js?v=$(stat -c %Y /var/www/html/js/main.js)" "$REF/page.html" && ok "page loads the new js/main.js (?v=mtime)" || bad "main.js ?v"
curl -s -o "$REF/served.js" http://127.0.0.1/js/main.js && cmp -s "$REF/served.js" "$REF/t/var/www/html/js/main.js" \
  && ok "served main.js == $TARGET" || bad "served main.js"
code=$(curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1/daily/plus1.json)
[[ $code == 200 ]] && ok "daily/plus1.json served (200)" || bad "daily/plus1.json ($code)"
echo "RESULT: $([[ $fail -eq 0 ]] && echo PASS || echo FAIL)   (rollback: sudo bash $SRC/deploy/rollback-forecast-refresh.sh)"
exit $fail
