#!/bin/bash
# Rain and snow on the clock digits (flare.js clock interaction + flare.php "clock" switch). Run ON the dashboard:
#   sudo bash clock-snow.sh
# Installs from the PINNED commit TARGET (git show), never the working tree. Live files must equal BASE.
# Rollback: sudo bash <repo>/deploy/rollback-clock-snow.sh   (re-installs BASE's files, also pinned)
set -uo pipefail
SRC=$(cd "$(dirname "$0")/.." && pwd); BASE=876dd89; TARGET=f6bb2af
TS=$(date +%Y%m%d-%H%M%S); BK=/home/jim/backups/clock-snow-$TS
FILES=(var/www/html/js/flare.js var/www/html/php/flare.php var/www/html/php/flare.example.json)
die() { echo "ABORT: $*"; echo "RESULT: FAIL"; exit 1; }
[[ $EUID -eq 0 ]] || die "run with sudo"
OWNER=$(stat -c %U "$SRC"); REF=$(mktemp -d); trap 'rm -rf "$REF"' EXIT
show() { mkdir -p "$(dirname "$3")"; runuser -u "$OWNER" -- git -C "$SRC" show "$1:$2" > "$3" 2> "$REF/err" || die "git show $1:$2: $(head -2 "$REF/err")"; }
for P in "${FILES[@]}"; do show "$BASE" "$P" "$REF/base/$P"; show "$TARGET" "$P" "$REF/t/$P"; done
echo "installing from $TARGET ($(runuser -u "$OWNER" -- git -C "$SRC" log -1 --format=%s "$TARGET" | cut -c1-70))"
for P in "${FILES[@]}"; do cmp -s "$REF/base/$P" "/$P" || die "live /$P differs from $BASE (drift); nothing changed"; done
php -l "$REF/t/var/www/html/php/flare.php" >/dev/null || die "flare.php syntax"
install -d -m 700 -o jim -g jim "$BK"
tar -czf "$BK/html-$TS.tar.gz" -C / var/www/html usr/local/bin/dashboard && tar -tzf "$BK/html-$TS.tar.gz" >/dev/null || die "backup"
for P in "${FILES[@]}"; do cp -a "/$P" "$BK/"; done; echo "backup: $BK"
for P in "${FILES[@]}"; do install -o www-data -g www-data -m 644 "$REF/t/$P" "/$P"; done
fail=0; ok() { echo "ok   $*"; }; bad() { echo "FAIL $*"; fail=1; }
for P in "${FILES[@]}"; do cmp -s "$REF/t/$P" "/$P" && ok "/$P == $TARGET" || bad "/$P != $TARGET"; done
page=$(curl -s http://127.0.0.1/)
grep -q "js/flare.js?v=$(stat -c %Y /var/www/html/js/flare.js)" <<<"$page" && ok "page loads the new flare.js (?v=mtime)" || bad "flare.js ?v"
curl -s -o "$REF/served.js" http://127.0.0.1/js/flare.js && cmp -s "$REF/served.js" "$REF/t/var/www/html/js/flare.js" \
  && ok "served flare.js == $TARGET" || bad "served flare.js"
cfg=$(curl -s http://127.0.0.1/php/flare.php)
grep -q '"clock":' <<<"$cfg" && ok "flare.php returns effects.clock ($(grep -o '"clock":[a-z]*' <<<"$cfg"))" || bad "flare.php clock key: $cfg"
echo "RESULT: $([[ $fail -eq 0 ]] && echo PASS || echo FAIL)   (rollback: sudo bash $SRC/deploy/rollback-clock-snow.sh)"
exit $fail
