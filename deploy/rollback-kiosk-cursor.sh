#!/bin/bash
# Undo kiosk-cursor.sh: re-install BASE's main.css + launcher (pinned, git show) and stop unclutter-xfixes.
# The package stays installed (the old launcher doesn't start it); remove with: sudo apt remove unclutter-xfixes
set -euo pipefail
SRC=$(cd "$(dirname "$0")/.." && pwd); BASE=67d1252
[[ $EUID -eq 0 ]] || { echo "run with sudo"; exit 1; }
OWNER=$(stat -c %U "$SRC"); REF=$(mktemp); trap 'rm -f "$REF"' EXIT
runuser -u "$OWNER" -- git -C "$SRC" show "$BASE:var/www/html/css/main.css" > "$REF"
install -o www-data -g www-data -m 644 "$REF" /var/www/html/css/main.css
runuser -u "$OWNER" -- git -C "$SRC" show "$BASE:home/jim/bin/dashboard-kiosk" > "$REF"
install -o jim -g jim -m 755 "$REF" /home/jim/bin/dashboard-kiosk
pkill -u jim -f '^unclutter-xfixes( |$)' || true
echo "rolled back to $BASE; reload the kiosk page (ctrl+shift+r)"
