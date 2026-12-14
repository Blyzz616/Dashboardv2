#!/bin/bash
# sudo bash rollback-remove-moisture.sh /home/jim/backups/remove-moisture-<TS>
set -euo pipefail; BK=${1:?backup dir}; WEB=/var/www/html
[[ $EUID -eq 0 ]] || { echo "run with sudo"; exit 1; }
install -o www-data -g www-data -m 644 "$BK/index.php"    $WEB/index.php
install -o www-data -g www-data -m 644 "$BK/main.js"      $WEB/js/main.js
install -o www-data -g www-data -m 644 "$BK/main.css"     $WEB/css/main.css
install -o www-data -g www-data -m 644 "$BK/moisture.php" $WEB/php/moisture.php
install -o root -g www-data -m 640 "$BK/config.local.php" $WEB/php/config.local.php
php -l $WEB/index.php >/dev/null && php -l $WEB/php/config.local.php >/dev/null
echo "/ -> $(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1/)   rolled back from $BK"
