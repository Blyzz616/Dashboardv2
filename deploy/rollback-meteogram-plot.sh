#!/bin/bash
# Undo meteogram-plot.sh: re-install the PINNED pre-change yr.sh (BASE) by git show and run it once.
# sudo bash rollback-meteogram-plot.sh
set -euo pipefail
SRC=$(cd "$(dirname "$0")/.." && pwd); BASE=6d31554; P=usr/local/bin/dashboard/yr.sh
[[ $EUID -eq 0 ]] || { echo "run with sudo"; exit 1; }
OWNER=$(stat -c %U "$SRC"); REF=$(mktemp); trap 'rm -f "$REF"' EXIT
runuser -u "$OWNER" -- git -C "$SRC" show "$BASE:$P" > "$REF"
install -o root -g root -m 754 "$REF" "/$P"; cmp -s "$REF" "/$P" && echo "ok   /$P == $BASE"
timeout 90 bash "/$P" && echo "ok   yr.sh ran; yr.svg has the wind panel again"
echo "rolled back; reload the kiosk page (ctrl+shift+r)"
