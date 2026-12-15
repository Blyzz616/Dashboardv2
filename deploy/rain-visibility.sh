#!/bin/bash
# Rain visibility 3x (flare.js RAIN constant). Run ON the dashboard: sudo bash rain-visibility.sh
# Installs from the PINNED commit TARGET (git show), never the working tree. Live flare.js must equal BASE
# (0694ee5; its flare.js is the one flare.sh installed from 2f56011).
# Rollback: sudo bash <repo>/deploy/rollback-rain-visibility.sh   (re-installs BASE's flare.js, also pinned)
set -uo pipefail
SRC=$(cd "$(dirname "$0")/.." && pwd); BASE=0694ee5; TARGET=c2af423
TS=$(date +%Y%m%d-%H%M%S); BK=/home/jim/backups/rain-visibility-$TS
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
page=$(curl -s http://127.0.0.1/)
grep -q "js/flare.js?v=$(stat -c %Y /var/www/html/js/flare.js)" <<<"$page" && ok "page loads the new flare.js (?v=mtime)" || bad "flare.js ?v"
curl -s http://127.0.0.1/js/flare.js | grep -qF "const RAIN = { width: 2, alpha: [0.17, 0.26], len: [10, 20], rgb: '190,205,225' };" \
  && ok "served flare.js: rain 3x" || bad "served flare.js"
echo "RESULT: $([[ $fail -eq 0 ]] && echo PASS || echo FAIL)   (rollback: sudo bash $SRC/deploy/rollback-rain-visibility.sh)"
exit $fail
