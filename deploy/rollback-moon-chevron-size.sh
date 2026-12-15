#!/bin/bash
# Undo moon-chevron-size.sh: re-install the PINNED pre-change files (BASE) by git show. sudo bash rollback-moon-chevron-size.sh
set -euo pipefail
SRC=$(cd "$(dirname "$0")/.." && pwd); BASE=2f56011
[[ $EUID -eq 0 ]] || { echo "run with sudo"; exit 1; }
OWNER=$(stat -c %U "$SRC"); REF=$(mktemp); trap 'rm -f "$REF"' EXIT
for P in var/www/html/js/moon.js var/www/html/css/main.css; do
  runuser -u "$OWNER" -- git -C "$SRC" show "$BASE:$P" > "$REF"
  install -o www-data -g www-data -m 644 "$REF" "/$P"; cmp -s "$REF" "/$P" && echo "ok   /$P == $BASE"
done
echo "rolled back; reload the kiosk page (ctrl+shift+r)"
