#!/bin/bash
# HISTORICAL: executed 2026-12-13 10:20. References db_write.sh/database.php, which were
# removed later (remove-dead-db). Do not re-run.
# Deploy Blyzz616/Dashboardv2@sync-live to the dashboard. PREPARED, NOT EXECUTED.
# Run ON the dashboard as jim:  sudo bash deploy-sync-live.sh /path/to/Dashboardv2-checkout /path/to/live.sha256
# Secrets are extracted from the CURRENT live files on the server; they never leave the box.
set -euo pipefail
SRC=${1:?repo checkout path}
BIN=/usr/local/bin/dashboard; WEB=/var/www/html
TS=$(date +%Y%m%d-%H%M%S); BK=/home/jim/backups/deploy-$TS
[[ $EUID -eq 0 ]] || { echo "run with sudo"; exit 1; }

# 0. Pre-flight: the 5 live files must still match what sync-live was built from.
#    Checksums of the live files are NOT committed (they'd allow offline guessing of the secrets
#    they contain). Pass the local, gitignored sums file as $2 (deploy/live.sha256 on the CT).
SUMS=${2:?path to live.sha256 (not in repo)}
sha256sum -c --quiet "$SUMS"

# 0b. Files NOT deployed must already be identical to the repo (else live drifted) -- abort before any change
# index.php, main.js, main.css, graph.plot are identical to live -> must match, not copied
for f in var/www/html/index.php var/www/html/js/main.js var/www/html/css/main.css usr/local/bin/dashboard/graphs/graph.plot; do
  cmp -s "$SRC/$f" "/$f" || { echo "UNEXPECTED DRIFT: /$f"; exit 1; }
done

# 1. Back up the 5 live files (+ full tree, again)
mkdir -p "$BK"
cp -a $BIN/call.sh $BIN/db_write.sh $BIN/yr.sh $WEB/php/database.php $WEB/php/moisture.php "$BK"/
tar -czf /home/jim/backups/html-$TS.tar.gz -C / var/www/html usr/local/bin/dashboard
tar -tzf /home/jim/backups/html-$TS.tar.gz >/dev/null && echo "backup ok: $BK + html-$TS.tar.gz"
chown -R jim:jim "$BK" /home/jim/backups/html-$TS.tar.gz

# 2. Create config files from current live values
val() { sed -nE "s/^$2=\"(.*)\"$/\1/p" "$1" | head -1; }
phpval() { sed -nE "s/^\\\$$2 = \"(.*)\";.*$/\1/p" "$1" | head -1; }
umask 077
# emit NAME VALUE -> NAME=<shell-quoted value>; refuses empty values
emit() { [[ -n "$2" ]] || { echo "empty value for $1" >&2; exit 1; }; printf '%s=%q\n' "$1" "$2"; }
{
  emit LAT              "$(val $BIN/call.sh LAT)"
  emit LON              "$(val $BIN/call.sh LON)"
  emit APP_ID           "$(val $BIN/call.sh APP_ID)"
  emit DB_HOST          "$(val $BIN/db_write.sh DB_HOST)"
  emit DB_USER          "$(val $BIN/db_write.sh DB_USER)"
  emit DB_PASS          "$(val $BIN/db_write.sh DB_PASS)"
  emit DB_NAME          "$(val $BIN/db_write.sh DB_NAME)"
  emit GRAYLOG_GELF_URL "$(grep -oE 'http://[^ ]+/gelf' $BIN/call.sh | head -1)"
  emit YR_LOCATION      "$(grep -oE 'content/[^/]+/meteogram' $BIN/yr.sh | cut -d/ -f2)"
} > $BIN/config.local.sh
chown root:root $BIN/config.local.sh; chmod 600 $BIN/config.local.sh
q() { printf "%s" "$1" | sed "s/\\\\/\\\\\\\\/g; s/'/\\\\'/g"; }   # escape for PHP single quotes
cat > $WEB/php/config.local.php <<CFG
<?php
return [
    'db_host'  => '$(q "$(phpval $WEB/php/database.php servername)")',
    'db_user'  => '$(q "$(phpval $WEB/php/database.php username)")',
    'db_pass'  => '$(q "$(phpval $WEB/php/database.php password)")',
    'db_name'  => '$(q "$(phpval $WEB/php/database.php dbname)")',
    'esp32_ip' => '$(q "$(phpval $WEB/php/moisture.php esp32_ip)")',
];
CFG
chown root:www-data $WEB/php/config.local.php; chmod 640 $WEB/php/config.local.php
# every value must be non-empty
! grep -q "=> ''" $WEB/php/config.local.php || { echo "empty value in config.local.php"; exit 1; }
bash -n $BIN/config.local.sh
# round-trip: sourcing the file must reproduce the live values exactly
( source $BIN/config.local.sh
  [[ "$DB_PASS" == "$(val $BIN/db_write.sh DB_PASS)" && "$APP_ID" == "$(val $BIN/call.sh APP_ID)" ]] ) \
  || { echo "config.local.sh round-trip mismatch"; exit 1; }

# 3. php -l on every changed PHP file (repo versions + the new config) BEFORE deploying
for f in "$SRC"/var/www/html/index.php "$SRC"/var/www/html/php/*.php $WEB/php/config.local.php; do php -l "$f"; done
for f in "$SRC"/usr/local/bin/dashboard/*.sh; do bash -n "$f"; done

# 4. Deploy (code files only; runtime dirs untouched). Keep owners/modes as live.
install -o root -g root -m 754 "$SRC"/usr/local/bin/dashboard/{call,db_write,yr}.sh $BIN/
install -o www-data -g www-data -m 644 "$SRC"/var/www/html/php/{database,moisture}.php $WEB/php/
echo "deployed"
