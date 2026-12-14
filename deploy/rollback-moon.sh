#!/bin/bash
# sudo bash rollback-moon.sh /home/jim/backups/moon-<TS>   (restores index.php + main.js; removes the new moon files)
set -euo pipefail; BK=${1:?backup dir}; W=/var/www/html
[[ $EUID -eq 0 ]] || { echo "run with sudo"; exit 1; }
install -o www-data -g www-data -m 644 "$BK/index.php" $W/index.php
install -o www-data -g www-data -m 644 "$BK/main.js" $W/js/main.js
rm -f $W/js/moon.js $W/img/moon/lit.json; rm -rf $W/js/vendor
php -l $W/index.php >/dev/null && echo "/ -> $(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1/)   rolled back from $BK"
