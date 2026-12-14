#!/bin/bash
# sudo bash rollback-atomic-writes.sh /home/jim/backups/atomic-writes-<TS>
set -euo pipefail; BK=${1:?backup dir}
[[ $EUID -eq 0 ]] || { echo "run with sudo"; exit 1; }
install -o root -g root -m 644 "$BK/graph.plot" /usr/local/bin/dashboard/graphs/graph.plot
install -o root -g root -m 754 "$BK/call.sh" /usr/local/bin/dashboard/call.sh
install -o www-data -g www-data -m 644 "$BK/index.php" /var/www/html/index.php
php -l /var/www/html/index.php >/dev/null && echo "/ -> $(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1/)   rolled back from $BK"
