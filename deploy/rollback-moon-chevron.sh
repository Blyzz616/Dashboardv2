#!/bin/bash
# sudo bash rollback-moon-chevron.sh /home/jim/backups/moon-chevron-<TS>
set -euo pipefail; BK=${1:?backup dir}; W=/var/www/html
[[ $EUID -eq 0 ]] || { echo "run with sudo"; exit 1; }
install -o www-data -g www-data -m 644 "$BK/index.php" $W/index.php
install -o www-data -g www-data -m 644 "$BK/main.js"   $W/js/main.js
install -o www-data -g www-data -m 644 "$BK/moon.js"   $W/js/moon.js
install -o www-data -g www-data -m 644 "$BK/main.css"  $W/css/main.css
install -o www-data -g www-data -m 644 "$BK/lit.json"  $W/img/moon/lit.json
php -l $W/index.php >/dev/null && echo "/ -> $(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1/)   rolled back from $BK"
