#!/bin/bash
# Undo current-refresh.sh: re-install the PINNED pre-change main.js (BASE) by git show. sudo bash rollback-current-refresh.sh
set -euo pipefail
SRC=$(cd "$(dirname "$0")/.." && pwd); BASE=06014a2
[[ $EUID -eq 0 ]] || { echo "run with sudo"; exit 1; }
OWNER=$(stat -c %U "$SRC"); REF=$(mktemp); trap 'rm -f "$REF"' EXIT
P=var/www/html/js/main.js
runuser -u "$OWNER" -- git -C "$SRC" show "$BASE:$P" > "$REF"
install -o www-data -g www-data -m 644 "$REF" "/$P"; cmp -s "$REF" "/$P" && echo "ok   /$P == $BASE"
echo "rolled back; reload the kiosk page (ctrl+shift+r)"
