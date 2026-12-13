#!/bin/bash
# HISTORICAL: executed 2026-12-13 10:20. References db_write.sh/database.php, which were
# removed later (remove-dead-db). Do not re-run.
# sudo bash rollback.sh /home/jim/backups/deploy-<TS>
set -euo pipefail; BK=${1:?}
install -o root -g root -m 754 $BK/{call,db_write,yr}.sh /usr/local/bin/dashboard/
install -o www-data -g www-data -m 644 $BK/{database,moisture}.php /var/www/html/php/
echo "rolled back (config.local.* left in place, harmless)"
