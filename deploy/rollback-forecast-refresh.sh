#!/bin/bash
# Undo forecast-refresh.sh: re-install the PINNED pre-change files (BASE) by git show. sudo bash rollback-forecast-refresh.sh
set -euo pipefail
SRC=$(cd "$(dirname "$0")/.." && pwd); BASE=ea19bb0
[[ $EUID -eq 0 ]] || { echo "run with sudo"; exit 1; }
OWNER=$(stat -c %U "$SRC"); REF=$(mktemp); trap 'rm -f "$REF"' EXIT
P=usr/local/bin/dashboard/call.sh
runuser -u "$OWNER" -- git -C "$SRC" show "$BASE:$P" > "$REF"
install -o root -g root -m 754 "$REF" "/$P"; cmp -s "$REF" "/$P" && echo "ok   /$P == $BASE"
for P in var/www/html/index.php var/www/html/js/main.js; do
  runuser -u "$OWNER" -- git -C "$SRC" show "$BASE:$P" > "$REF"
  install -o www-data -g www-data -m 644 "$REF" "/$P"; cmp -s "$REF" "/$P" && echo "ok   /$P == $BASE"
done
echo "rolled back (call.sh takes effect at the next cron run); reload the kiosk page (ctrl+shift+r)"
