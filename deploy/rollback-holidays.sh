#!/bin/bash
# sudo bash rollback-holidays.sh /home/jim/backups/holidays-<TS>
# Restores index.php/main.css, removes holidays.php + example + Apache rule. Keeps holidays.local.json (your data).
set -euo pipefail; BK=${1:?backup dir}; W=/var/www/html
[[ $EUID -eq 0 ]] || { echo "run with sudo"; exit 1; }
install -o www-data -g www-data -m 644 "$BK/index.php" $W/index.php
install -o www-data -g www-data -m 644 "$BK/main.css" $W/css/main.css
rm -f $W/php/holidays.php $W/php/holidays.example.json
a2disconf -q dashboard-private >/dev/null 2>&1 || true; rm -f /etc/apache2/conf-available/dashboard-private.conf
apache2ctl configtest && systemctl reload apache2
php -l $W/index.php >/dev/null && echo "/ -> $(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1/)   rolled back from $BK (holidays.local.json kept)"
