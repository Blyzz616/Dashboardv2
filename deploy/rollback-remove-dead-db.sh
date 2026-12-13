#!/bin/bash
# Undo remove-dead-db.sh.  sudo bash rollback-remove-dead-db.sh /home/jim/backups/remove-db-<TS>
set -euo pipefail
BK=${1:?backup dir from remove-dead-db.sh}
BIN=/usr/local/bin/dashboard; WEB=/var/www/html
[[ $EUID -eq 0 ]] || { echo "run with sudo"; exit 1; }
for f in root.crontab.before config.local.sh config.local.php db_write.sh database.php; do
  [[ -f $BK/$f ]] || { echo "missing $BK/$f"; exit 1; }
done
echo "--- root crontab diff (current -> restored):"
diff -u <(crontab -l -u root) "$BK/root.crontab.before" || true
crontab -u root "$BK/root.crontab.before"
install -o root -g root -m 754 "$BK/db_write.sh" $BIN/db_write.sh
install -o www-data -g www-data -m 644 "$BK/database.php" $WEB/php/database.php
install -o root -g root -m 600 "$BK/config.local.sh" $BIN/config.local.sh
install -o root -g www-data -m 640 "$BK/config.local.php" $WEB/php/config.local.php
bash -n $BIN/config.local.sh && php -l $WEB/php/config.local.php >/dev/null && php -l $WEB/php/database.php >/dev/null
echo "rolled back from $BK (backup copies left in place)"
