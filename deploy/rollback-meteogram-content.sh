#!/bin/bash
# sudo bash rollback-meteogram-content.sh /home/jim/backups/meteogram-content-<TS>
set -euo pipefail; BK=${1:?backup dir}; W=/var/www/html
[[ $EUID -eq 0 ]] || { echo "run with sudo"; exit 1; }
install -o www-data -g www-data -m 644 "$BK/index.php" $W/index.php
install -o www-data -g www-data -m 644 "$BK/main.js" $W/js/main.js
install -o www-data -g www-data -m 644 "$BK/layout-log.php" $W/php/layout-log.php
php -l $W/index.php >/dev/null && echo "/ -> $(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1/)   rolled back from $BK"
