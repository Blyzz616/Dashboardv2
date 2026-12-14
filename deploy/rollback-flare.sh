#!/bin/bash
# Undo flare.sh: sudo bash rollback-flare.sh /home/jim/backups/flare-<TS>
# Puts index.php + main.css back to the PINNED pre-flare commit BASE (git show, not the working tree; that also drops the
# inert flare rules holiday-centre.sh installed) and removes the files flare.sh added. Leaves php/flare.local.json alone.
# The exact pre-deploy files are also in the backup dir (index.php, main.css, html-<TS>.tar.gz).
set -euo pipefail
BK=${1:?backup dir}; BASE=58e7b1e
SRC=$(cd "$(dirname "$0")/.." && pwd)
[[ $EUID -eq 0 ]] || { echo "run with sudo"; exit 1; }
[[ -f $BK/index.php && -f $BK/main.css ]] || { echo "missing backup files in $BK"; exit 1; }
OWNER=$(stat -c %U "$SRC"); REF=$(mktemp -d); trap 'rm -rf "$REF"' EXIT
for P in var/www/html/index.php var/www/html/css/main.css; do
  runuser -u "$OWNER" -- git -C "$SRC" show "$BASE:$P" > "$REF/f"
  install -o www-data -g www-data -m 644 "$REF/f" "/$P"
  cmp -s "$REF/f" "/$P" && echo "ok   /$P == $BASE"
done
[[ -f $BK/absent-before.txt ]] && while read -r f; do case $f in /var/www/html/*) rm -f -- "$f";; esac; done < "$BK/absent-before.txt"
rmdir /var/www/html/img/flare 2>/dev/null || true
echo "rolled back to $BASE; reload the kiosk page (ctrl+shift+r)"
