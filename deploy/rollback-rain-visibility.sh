#!/bin/bash
# Undo rain-visibility.sh: re-install the PINNED pre-change flare.js (BASE) by git show. sudo bash rollback-rain-visibility.sh
set -euo pipefail
SRC=$(cd "$(dirname "$0")/.." && pwd); BASE=0694ee5
[[ $EUID -eq 0 ]] || { echo "run with sudo"; exit 1; }
OWNER=$(stat -c %U "$SRC"); REF=$(mktemp); trap 'rm -f "$REF"' EXIT
P=var/www/html/js/flare.js
runuser -u "$OWNER" -- git -C "$SRC" show "$BASE:$P" > "$REF"
install -o www-data -g www-data -m 644 "$REF" "/$P"; cmp -s "$REF" "/$P" && echo "ok   /$P == $BASE"
echo "rolled back; reload the kiosk page (ctrl+shift+r)"
