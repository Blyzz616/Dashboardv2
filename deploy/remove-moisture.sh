#!/bin/bash
# Work item 1: remove the lemon-moisture tile.  Run ON the dashboard:  sudo bash remove-moisture.sh
# Rollback: sudo bash rollback-remove-moisture.sh /home/jim/backups/remove-moisture-<TS>
set -uo pipefail
SRC=$(cd "$(dirname "$0")/.." && pwd); BASE=https     # branch the live files must currently match
WEB=/var/www/html; CFG=$WEB/php/config.local.php
TS=$(date +%Y%m%d-%H%M%S); BK=/home/jim/backups/remove-moisture-$TS
die() { echo "ABORT: $*"; echo "RESULT: FAIL"; exit 1; }
[[ $EUID -eq 0 ]] || die "run with sudo"

# ---- 0. Drift check: live must equal the base branch before we change it ----
REF=$(mktemp -d); trap 'rm -rf "$REF"' EXIT
for f in index.php js/main.js css/main.css php/moisture.php; do
  # Run git as the checkout's owner: as root git may refuse jim's repo ("dubious ownership"), and on this
  # git (2.34.1 Ubuntu backport) `-c safe.directory=` is ignored; SUDO_UID trust only covers plain `sudo`.
  runuser -u "$(stat -c %U "$SRC")" -- git -C "$SRC" show "$BASE:var/www/html/$f" > "$REF/f" 2> "$REF/err" \
    || die "git show $BASE:var/www/html/$f failed (not drift): $(head -2 "$REF/err")"
  cmp -s "$REF/f" "$WEB/$f" || die "live $f differs from $BASE (drift); nothing changed"
done
grep -qE "^[[:space:]]*'esp32_ip'[[:space:]]*=>" "$CFG" || die "esp32_ip not found in $CFG"

# ---- 1. Backup ----
install -d -m 700 "$BK"
tar -czf "$BK/html-$TS.tar.gz" -C / var/www/html usr/local/bin/dashboard && tar -tzf "$BK/html-$TS.tar.gz" >/dev/null || die "backup"
cp -a "$WEB/index.php" "$WEB/js/main.js" "$WEB/css/main.css" "$CFG" "$BK/"
echo "backup: $BK"

# ---- 2. Pre-install checks on the new files ----
php -l "$SRC/var/www/html/index.php" >/dev/null || die "php -l index.php (new)"
grep -vE "^[[:space:]]*(//[[:space:]]*ESP32.*|'esp32_ip'[[:space:]]*=>.*)$" "$CFG" > "$BK/config.local.php.new"
php -l "$BK/config.local.php.new" >/dev/null || die "php -l new config.local.php"

# ---- 3. Install ----
install -o www-data -g www-data -m 644 "$SRC/var/www/html/index.php"   "$WEB/index.php"
install -o www-data -g www-data -m 644 "$SRC/var/www/html/js/main.js"  "$WEB/js/main.js"
install -o www-data -g www-data -m 644 "$SRC/var/www/html/css/main.css" "$WEB/css/main.css"
install -o root -g www-data -m 640 "$BK/config.local.php.new" "$CFG"; rm -f "$BK/config.local.php.new"
mv "$WEB/php/moisture.php" "$BK/moisture.php"
chmod 600 "$BK"/*.php "$BK"/*.js "$BK"/*.css 2>/dev/null

# ---- 4. Verify ----
fail=0; ok() { echo "ok   $*"; }; bad() { echo "FAIL $*"; fail=1; }
ELOG=/var/log/apache2/error.log; L0=$(wc -l < $ELOG)
for f in index.php js/main.js css/main.css; do cmp -s "$SRC/var/www/html/$f" "$WEB/$f" && ok "$f == repo" || bad "$f != repo"; done
php -l "$WEB/index.php" >/dev/null && ok "php -l index.php" || bad "php -l index.php"
keys=$(php -r 'echo json_encode(array_keys(require $argv[1]));' "$CFG"); [[ $keys == "[]" ]] && ok "config.local.php keys: $keys" || bad "config.local.php keys: $keys"
[[ $(stat -c '%U:%G %a' "$CFG") == "root:www-data 640" ]] && ok "config.local.php perms" || bad "config.local.php perms"
page=$(curl -s -w '\n%{http_code}' http://127.0.0.1/); code=${page##*$'\n'}
[[ $code == 200 ]] && ok "/ -> 200" || bad "/ -> $code"
grep -qiE 'lemon|moisture' <<<"$page" && bad "page still mentions moisture" || ok "page has no moisture markup"
grep -q 'wind-speed' <<<"$page" && ok "wind cell still present" || bad "wind cell missing"
c=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1/php/moisture.php); [[ $c == 404 ]] && ok "moisture.php -> 404" || bad "moisture.php -> $c"
curl -s http://127.0.0.1/js/main.js | grep -q updateMoisture && bad "served main.js still polls moisture" || ok "served main.js has no moisture polling"
new=$(tail -n +$((L0+1)) $ELOG | grep -iE 'php (fatal|parse|warning|notice)' | grep -v wind_direction)
[[ -z $new ]] && ok "no new PHP errors (excl. known \$wind_direction)" || { bad "new PHP errors:"; echo "$new"; }
echo "RESULT: $([[ $fail -eq 0 ]] && echo PASS || echo FAIL)   (rollback: sudo bash $SRC/deploy/rollback-remove-moisture.sh $BK)"
exit $fail
