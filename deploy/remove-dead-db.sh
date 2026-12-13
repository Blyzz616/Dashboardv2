#!/bin/bash
# Remove the dead DB path from the dashboard (DB host decommissioned 2026-12-13).
# Run ON the dashboard:  sudo bash remove-dead-db.sh
# Rollback:              sudo bash rollback-remove-dead-db.sh /home/jim/backups/remove-db-<TS>
set -uo pipefail
BIN=/usr/local/bin/dashboard; WEB=/var/www/html
CFG_SH=$BIN/config.local.sh; CFG_PHP=$WEB/php/config.local.php
DBW=$BIN/db_write.sh; DBP=$WEB/php/database.php
TS=$(date +%Y%m%d-%H%M%S); BK=/home/jim/backups/remove-db-$TS
die() { echo "ABORT: $*"; echo "RESULT: FAIL"; exit 1; }
[[ $EUID -eq 0 ]] || die "run with sudo"

# ---- Pre-flight: no changes made yet ----
for f in "$DBW" "$DBP" "$CFG_SH" "$CFG_PHP"; do [[ -f $f ]] || die "missing $f"; done
crontab -l -u root > /tmp/rmdb.cron.$$ || die "cannot read root crontab"
# Count active (non-comment) lines that run db_write.sh. Must be exactly one.
n=$(grep -vE '^\s*#' /tmp/rmdb.cron.$$ | grep -cF 'db_write.sh')
[[ $n -eq 1 ]] || { rm -f /tmp/rmdb.cron.$$; die "expected 1 active db_write.sh cron line, found $n"; }

# ---- 1. Backup ----
mkdir -p "$BK" && chmod 700 "$BK"
mv /tmp/rmdb.cron.$$ "$BK/root.crontab.before"
cp -a "$CFG_SH"  "$BK/config.local.sh"
cp -a "$CFG_PHP" "$BK/config.local.php"
tar -czf "$BK/html-$TS.tar.gz" -C / var/www/html usr/local/bin/dashboard || die "tar backup failed"
tar -tzf "$BK/html-$TS.tar.gz" >/dev/null || die "tar backup does not list"
echo "backup dir: $BK (crontab, both config files, full tree tar)"

# ---- 2. Crontab: drop ONLY the db_write.sh line ----
awk '!/^[[:space:]]*#/ && index($0,"db_write.sh") {next} {print}' "$BK/root.crontab.before" > "$BK/root.crontab.after"
[[ $(( $(wc -l < "$BK/root.crontab.before") - $(wc -l < "$BK/root.crontab.after") )) -eq 1 ]] || die "crontab edit would not remove exactly one line"
echo "--- root crontab diff (before -> after):"
diff -u "$BK/root.crontab.before" "$BK/root.crontab.after"
crontab -u root "$BK/root.crontab.after" || die "crontab install failed (nothing else changed)"

# ---- 3. Move (not delete) the dead files into the backup ----
mv "$DBW" "$BK/db_write.sh"
mv "$DBP" "$BK/database.php"

# ---- 4. Strip DB settings from the live config files (keep owner/mode) ----
grep -vE '^DB_(HOST|USER|PASS|NAME)=' "$BK/config.local.sh" > "$CFG_SH.new"
grep -vE "^[[:space:]]*'db_(host|user|pass|name)'[[:space:]]*=>" "$BK/config.local.php" > "$CFG_PHP.new"
chown root:root "$CFG_SH.new" && chmod 600 "$CFG_SH.new" && mv "$CFG_SH.new" "$CFG_SH"
chown root:www-data "$CFG_PHP.new" && chmod 640 "$CFG_PHP.new" && mv "$CFG_PHP.new" "$CFG_PHP"
chown -R jim:jim "$BK"; chmod 600 "$BK"/*   # backup holds secrets: owner-only

# ---- 5. Verify ----
fail=0; ok() { echo "ok   $*"; }; bad() { echo "FAIL $*"; fail=1; }
bash -n "$CFG_SH" && ok "bash -n config.local.sh" || bad "bash -n config.local.sh"
grep -qE '^DB_' "$CFG_SH" && bad "DB_* still in config.local.sh" || ok "no DB_* in config.local.sh"
( source "$CFG_SH"; for v in LAT LON APP_ID GRAYLOG_GELF_URL YR_LOCATION; do [[ -n ${!v:-} ]] || exit 1; done ) \
  && ok "config.local.sh: remaining 5 values set" || bad "config.local.sh lost a non-DB value"
php -l "$CFG_PHP" >/dev/null && ok "php -l config.local.php" || bad "php -l config.local.php"
keys=$(php -r 'echo implode(",", array_keys(require $argv[1]));' "$CFG_PHP")
[[ $keys == "esp32_ip" ]] && ok "config.local.php keys: $keys" || bad "config.local.php keys: $keys"
[[ $(stat -c '%U:%G %a' "$CFG_SH")  == "root:root 600" ]]     && ok "config.local.sh perms"  || bad "config.local.sh perms"
[[ $(stat -c '%U:%G %a' "$CFG_PHP") == "root:www-data 640" ]] && ok "config.local.php perms" || bad "config.local.php perms"
crontab -l -u root | grep -vE '^\s*#' | grep -qF 'db_write.sh' && bad "db_write.sh still in crontab" || ok "crontab clean"
crontab -l -u root | grep -qF 'call.sh' && crontab -l -u root | grep -qF 'yr.sh' && ok "call.sh + yr.sh still scheduled" || bad "call.sh/yr.sh cron line missing"
[[ ! -e $DBW && ! -e $DBP && -f $BK/db_write.sh && -f $BK/database.php ]] && ok "dead files moved to backup" || bad "file move"
for f in $BIN/call.sh $BIN/yr.sh; do bash -n "$f" && ok "bash -n $f" || bad "bash -n $f"; done
c=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1/php/database.php); [[ $c == 404 ]] && ok "database.php -> 404" || bad "database.php -> $c"
c=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1/php/moisture.php); [[ $c == 200 ]] && ok "moisture.php -> 200" || bad "moisture.php -> $c"
c=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1/);                 [[ $c == 200 ]] && ok "/ -> 200"            || bad "/ -> $c"
echo "RESULT: $([[ $fail -eq 0 ]] && echo PASS || echo FAIL)   (rollback: sudo bash $(dirname "$0")/rollback-remove-dead-db.sh $BK)"
exit $fail
