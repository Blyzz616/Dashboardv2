#!/bin/bash
# Work item 2b refinement: measure the DRAWN meteogram (not just the <object> box) + ?v=<mtime> cache-busting
# for main.js/main.css.  Run ON the dashboard:  sudo bash meteogram-content.sh
# Rollback: sudo bash rollback-meteogram-content.sh /home/jim/backups/meteogram-content-<TS>
set -uo pipefail
SRC=$(cd "$(dirname "$0")/.." && pwd); BASE=717079b   # commit currently deployed (meteogram.sh); not the branch, which has moved on
WEB=/var/www/html; TS=$(date +%Y%m%d-%H%M%S); BK=/home/jim/backups/meteogram-content-$TS
FILES=(var/www/html/index.php var/www/html/js/main.js var/www/html/php/layout-log.php)
die() { echo "ABORT: $*"; echo "RESULT: FAIL"; exit 1; }
[[ $EUID -eq 0 ]] || die "run with sudo"
OWNER=$(stat -c %U "$SRC"); g() { runuser -u "$OWNER" -- git -C "$SRC" "$@"; }

REF=$(mktemp -d); trap 'rm -rf "$REF"' EXIT
for p in "${FILES[@]}"; do
  g show "$BASE:$p" > "$REF/f" 2> "$REF/err" || die "git show $BASE:$p failed (not drift): $(head -2 "$REF/err")"
  cmp -s "$REF/f" "/$p" || die "live /$p differs from $BASE (drift); nothing changed"
done
install -d -m 700 "$BK"
tar -czf "$BK/html-$TS.tar.gz" -C / var/www/html usr/local/bin/dashboard home/jim/bin && tar -tzf "$BK/html-$TS.tar.gz" >/dev/null || die "backup"
for p in "${FILES[@]}"; do cp -a "/$p" "$BK/"; done; echo "backup: $BK"
for p in var/www/html/index.php var/www/html/php/layout-log.php; do php -l "$SRC/$p" >/dev/null || die "php -l $p"; done
for p in "${FILES[@]}"; do install -o www-data -g www-data -m 644 "$SRC/$p" "/$p"; done

fail=0; ok() { echo "ok   $*"; }; bad() { echo "FAIL $*"; fail=1; }
ELOG=/var/log/apache2/error.log; L0=$(wc -l < $ELOG)
for p in "${FILES[@]}"; do cmp -s "$SRC/$p" "/$p" || bad "/$p != repo"; done; ok "installed files == repo"
page=$(curl -s http://127.0.0.1/)
grep -qE 'js/main\.js\?v=[0-9]+' <<<"$page" && grep -qE 'css/main\.css\?v=[0-9]+' <<<"$page" && ok "page links main.js/main.css with ?v=<mtime>" || bad "cache-busting query missing"
c=$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' --data \
  '{"reason":"selftest","src":"../img/yr.svg","viewport":{"w":1360,"h":768,"dpr":1},"object":{"x":539,"y":24,"w":782,"h":391},"content":{"x":540,"y":25,"w":780,"h":260},"top_row":{"x":39,"y":24,"w":1282,"h":252},"overflow":{"taller_than_row":true},"content_overflow":{"taller_than_row":true}}' \
  http://127.0.0.1/php/layout-log.php)
[[ $c == 204 ]] && tail -1 /var/lib/dashboard/layout.jsonl | jq -e '.reason=="selftest" and .content.h==260 and .content_overflow.taller_than_row==true and .any_overflow==true' >/dev/null \
  && ok "layout-log accepts content + content_overflow" || bad "layout-log content fields (HTTP $c)"
new=$(tail -n +$((L0+1)) $ELOG | grep -iE 'php (fatal|parse|warning|notice)' | grep -v wind_direction)
[[ -z $new ]] && ok "no new PHP errors (excl. known \$wind_direction)" || { bad "new PHP errors:"; echo "$new"; }
echo "RESULT: $([[ $fail -eq 0 ]] && echo PASS || echo FAIL)   (rollback: sudo bash $SRC/deploy/rollback-meteogram-content.sh $BK)"
exit $fail
