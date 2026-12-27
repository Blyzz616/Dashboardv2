#!/bin/bash
# Bead/snow slopes from a smoothed outline (flare.js only). Run ON the dashboard:  sudo bash bead-slope.sh
# Installs from the PINNED commit TARGET (git show), never the working tree. Live files must equal BASE.
# Rollback: sudo bash <repo>/deploy/rollback-bead-slope.sh   (re-installs BASE's files, also pinned)
set -uo pipefail
SRC=$(cd "$(dirname "$0")/.." && pwd); BASE=df1d5fd; TARGET=565b63b
TS=$(date +%Y%m%d-%H%M%S); BK=/home/jim/backups/bead-slope-$TS
FILES=(var/www/html/js/flare.js)
die() { echo "ABORT: $*"; echo "RESULT: FAIL"; exit 1; }
[[ $EUID -eq 0 ]] || die "run with sudo"
OWNER=$(stat -c %U "$SRC"); REF=$(mktemp -d); trap 'rm -rf "$REF"' EXIT
show() { mkdir -p "$(dirname "$3")"; runuser -u "$OWNER" -- git -C "$SRC" show "$1:$2" > "$3" 2> "$REF/err" || die "git show $1:$2: $(head -2 "$REF/err")"; }
for P in "${FILES[@]}"; do show "$BASE" "$P" "$REF/base/$P"; show "$TARGET" "$P" "$REF/t/$P"; done
echo "installing from $TARGET ($(runuser -u "$OWNER" -- git -C "$SRC" log -1 --format=%s "$TARGET" | cut -c1-70))"
for P in "${FILES[@]}"; do cmp -s "$REF/base/$P" "/$P" || die "live /$P differs from $BASE (drift); nothing changed"; done
install -d -m 700 -o jim -g jim "$BK"
tar -czf "$BK/html-$TS.tar.gz" -C / var/www/html usr/local/bin/dashboard && tar -tzf "$BK/html-$TS.tar.gz" >/dev/null || die "backup"
for P in "${FILES[@]}"; do cp -a "/$P" "$BK/"; done; echo "backup: $BK"
for P in "${FILES[@]}"; do install -o www-data -g www-data -m 644 "$REF/t/$P" "/$P"; done
fail=0; ok() { echo "ok   $*"; }; bad() { echo "FAIL $*"; fail=1; }
for P in "${FILES[@]}"; do cmp -s "$REF/t/$P" "/$P" && ok "/$P == $TARGET" || bad "/$P != $TARGET"; done
curl -s -o "$REF/page.html" http://127.0.0.1/
for A in js/flare.js; do
  grep -q "$A?v=$(stat -c %Y /var/www/html/$A)" "$REF/page.html" && ok "page loads the new $A (?v=mtime)" || bad "$A ?v"
done
curl -s -o "$REF/served.js" http://127.0.0.1/js/flare.js && cmp -s "$REF/served.js" "$REF/t/var/www/html/js/flare.js" \
  && ok "served flare.js == $TARGET" || bad "served flare.js"
echo "RESULT: $([[ $fail -eq 0 ]] && echo PASS || echo FAIL)   (rollback: sudo bash $SRC/deploy/rollback-bead-slope.sh)"
exit $fail
