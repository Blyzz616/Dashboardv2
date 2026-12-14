#!/bin/bash
# Work item 2: yr.sh + call.sh atomic/validated updates, fallback only if yr.svg missing (2a),
# meteogram layout monitor + log endpoint + shot integration (2b).
# Run ON the dashboard:  sudo bash meteogram.sh        Rollback: sudo bash rollback-meteogram.sh <backup dir>
set -uo pipefail
SRC=$(cd "$(dirname "$0")/.." && pwd); BASE=remove-moisture
BIN=/usr/local/bin/dashboard; WEB=/var/www/html; LOGDIR=/var/lib/dashboard; SHOT=/home/jim/bin/shot
TS=$(date +%Y%m%d-%H%M%S); BK=/home/jim/backups/meteogram-$TS
die() { echo "ABORT: $*"; echo "RESULT: FAIL"; exit 1; }
[[ $EUID -eq 0 ]] || die "run with sudo"
OWNER=$(stat -c %U "$SRC")
g() { runuser -u "$OWNER" -- git -C "$SRC" "$@"; }   # git as checkout owner (see remove-moisture.sh)

# ---- 0. Drift check vs $BASE ----
REF=$(mktemp -d); trap 'rm -rf "$REF"' EXIT
for p in usr/local/bin/dashboard/call.sh usr/local/bin/dashboard/yr.sh var/www/html/index.php var/www/html/js/main.js home/jim/bin/shot; do
  g show "$BASE:$p" > "$REF/f" 2> "$REF/err" || die "git show $BASE:$p failed (not drift): $(head -2 "$REF/err")"
  cmp -s "$REF/f" "/$p" || die "live /$p differs from $BASE (drift); nothing changed"
done
[[ -e $WEB/php/layout-log.php ]] && die "$WEB/php/layout-log.php already exists"

# ---- 1. Backup ----
install -d -m 700 "$BK"
tar -czf "$BK/html-$TS.tar.gz" -C / var/www/html usr/local/bin/dashboard home/jim/bin && tar -tzf "$BK/html-$TS.tar.gz" >/dev/null || die "backup"
cp -a $BIN/call.sh $BIN/yr.sh $WEB/index.php $WEB/js/main.js $SHOT "$BK/"
echo "backup: $BK"

# ---- 2. Checks on the new files ----
for f in usr/local/bin/dashboard/call.sh usr/local/bin/dashboard/yr.sh home/jim/bin/shot; do bash -n "$SRC/$f" || die "bash -n $f"; done
for f in var/www/html/index.php var/www/html/php/layout-log.php; do php -l "$SRC/$f" >/dev/null || die "php -l $f"; done
echo "ok   bash -n / php -l"

# ---- 3. Install ----
install -d -o www-data -g www-data -m 755 "$LOGDIR"
install -o root -g root -m 754 "$SRC/usr/local/bin/dashboard/call.sh" "$SRC/usr/local/bin/dashboard/yr.sh" $BIN/
install -o www-data -g www-data -m 644 "$SRC/var/www/html/index.php" $WEB/index.php
install -o www-data -g www-data -m 644 "$SRC/var/www/html/js/main.js" $WEB/js/main.js
install -o www-data -g www-data -m 644 "$SRC/var/www/html/php/layout-log.php" $WEB/php/layout-log.php
install -o jim -g jim -m 755 "$SRC/home/jim/bin/shot" $SHOT
rm -f $WEB/img/metrogram.final.svg          # leftover name from the old yr.sh
echo "ok   installed"

# ---- 4. Verify ----
fail=0; ok() { echo "ok   $*"; }; bad() { echo "FAIL $*"; fail=1; }
ELOG=/var/log/apache2/error.log; L0=$(wc -l < $ELOG)
for p in usr/local/bin/dashboard/call.sh usr/local/bin/dashboard/yr.sh var/www/html/index.php var/www/html/js/main.js var/www/html/php/layout-log.php home/jim/bin/shot; do
  cmp -s "$SRC/$p" "/$p" || bad "/$p != repo"
done; ok "installed files == repo"
# 2a: yr.sh
t0=$(date +%s); timeout 60 bash $BIN/yr.sh; rc=$?; dt=$(( $(date +%s) - t0 ))
[[ $rc -eq 0 ]] && ok "yr.sh rc=0 in ${dt}s (no 270s sleep)" || bad "yr.sh rc=$rc"
xmlstarlet val -q -w $WEB/img/yr.svg && [[ $(xmlstarlet sel -t -v "local-name(/*)" $WEB/img/yr.svg) == svg ]] && ok "yr.svg valid SVG ($(stat -c %s $WEB/img/yr.svg) bytes)" || bad "yr.svg invalid"
[[ $(stat -c %U:%G $WEB/img/yr.svg) == www-data:www-data ]] && ok "yr.svg owner www-data" || bad "yr.svg owner"
ls -A $WEB/img | grep -q '^\.yr\.' && bad "yr.sh temp dir left behind" || ok "no yr.sh temp leftovers"
# call.sh
m0=$(stat -c %Y $WEB/json/full.json); sleep 1
timeout 60 bash $BIN/call.sh >/dev/null 2>&1; rc=$?
m1=$(stat -c %Y $WEB/json/full.json)
[[ $rc -eq 0 && $m1 -gt $m0 ]] && jq -e '.current.dt and (.hourly|length>0) and (.daily|length>0)' $WEB/json/full.json >/dev/null \
  && ok "call.sh rc=0, full.json refreshed and valid" || bad "call.sh rc=$rc (refreshed: $([[ $m1 -gt $m0 ]] && echo yes || echo no)) - see: journalctl -t dashboard-call"
ls -A $WEB/json | grep -q '^\.full\.json\.' && bad "call.sh temp left behind" || ok "no call.sh temp leftovers"
# page + fallback
page=$(curl -s http://127.0.0.1/); grep -q 'data="../img/yr.svg"' <<<"$page" && ok "page uses yr.svg" || bad "page does not use yr.svg"
# 2b endpoint
c=$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' \
     --data '{"reason":"selftest","src":"../img/yr.svg","viewport":{"w":1,"h":1,"dpr":1},"object":{"x":0,"y":0,"w":1,"h":1},"overflow":{}}' \
     http://127.0.0.1/php/layout-log.php)
[[ $c == 204 ]] && tail -1 $LOGDIR/layout.jsonl | jq -e '.reason=="selftest"' >/dev/null && ok "layout-log POST from loopback -> 204, logged" || bad "layout-log POST -> $c"
c=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1/php/layout-log.php); [[ $c == 405 ]] && ok "layout-log GET -> 405" || bad "layout-log GET -> $c"
LANIP=$(hostname -I | awk '{print $1}')
c=$(curl -s -o /dev/null -w '%{http_code}' -X POST --data '{}' "http://$LANIP/php/layout-log.php"); [[ $c == 403 ]] && ok "layout-log from non-loopback ($LANIP) -> 403" || bad "layout-log non-loopback -> $c"
[[ $(stat -c '%U:%G %a' $LOGDIR/layout.jsonl) == "www-data:www-data 644" ]] && ok "layout.jsonl www-data 644 (jim can read)" || bad "layout.jsonl perms"
new=$(tail -n +$((L0+1)) $ELOG | grep -iE 'php (fatal|parse|warning|notice)' | grep -v wind_direction)
[[ -z $new ]] && ok "no new PHP errors (excl. known \$wind_direction)" || { bad "new PHP errors:"; echo "$new"; }
echo "RESULT: $([[ $fail -eq 0 ]] && echo PASS || echo FAIL)   (rollback: sudo bash $SRC/deploy/rollback-meteogram.sh $BK)"
exit $fail
