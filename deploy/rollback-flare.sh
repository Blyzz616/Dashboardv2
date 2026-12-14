#!/bin/bash
# Undo flare.sh: sudo bash rollback-flare.sh /home/jim/backups/flare-<TS>
# Restores index.php + main.css from the backup and removes the files that flare.sh added. Leaves php/flare.local.json alone.
set -euo pipefail
BK=${1:?backup dir}
[[ $EUID -eq 0 ]] || { echo "run with sudo"; exit 1; }
[[ -f $BK/index.php && -f $BK/main.css ]] || { echo "missing backup files in $BK"; exit 1; }
install -o www-data -g www-data -m 644 "$BK/index.php" /var/www/html/index.php
install -o www-data -g www-data -m 644 "$BK/main.css" /var/www/html/css/main.css
[[ -f $BK/absent-before.txt ]] && while read -r f; do case $f in /var/www/html/*) rm -f -- "$f";; esac; done < "$BK/absent-before.txt"
rmdir /var/www/html/img/flare 2>/dev/null || true
echo "rolled back from $BK; reload the kiosk page (ctrl+shift+r)"
