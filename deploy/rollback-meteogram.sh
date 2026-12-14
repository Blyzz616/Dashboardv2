#!/bin/bash
# sudo bash rollback-meteogram.sh /home/jim/backups/meteogram-<TS>
# Restores call.sh, yr.sh, index.php, main.js, ~/bin/shot; removes php/layout-log.php. Keeps /var/lib/dashboard logs.
set -euo pipefail; BK=${1:?backup dir}
[[ $EUID -eq 0 ]] || { echo "run with sudo"; exit 1; }
install -o root -g root -m 754 "$BK/call.sh" "$BK/yr.sh" /usr/local/bin/dashboard/
install -o www-data -g www-data -m 644 "$BK/index.php" /var/www/html/index.php
install -o www-data -g www-data -m 644 "$BK/main.js"   /var/www/html/js/main.js
install -o jim -g jim -m 755 "$BK/shot" /home/jim/bin/shot
rm -f /var/www/html/php/layout-log.php
php -l /var/www/html/index.php >/dev/null
echo "/ -> $(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1/)   rolled back from $BK"
