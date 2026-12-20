#!/bin/bash
# Current conditions refreshed by JS every 5 min (main.js). Run ON the dashboard: sudo bash current-refresh.sh
# Installs from the PINNED commit TARGET (git show), never the working tree. Live main.js must equal BASE.
# Rollback: sudo bash <repo>/deploy/rollback-current-refresh.sh   (re-installs BASE's main.js, also pinned)
set -uo pipefail
SRC=$(cd "$(dirname "$0")/.." && pwd); BASE=06014a2; TARGET=4796cf7
TS=$(date +%Y%m%d-%H%M%S); BK=/home/jim/backups/current-refresh-$TS
FILES=(var/www/html/js/main.js)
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
grep -q "js/main.js?v=$(stat -c %Y /var/www/html/js/main.js)" <<<"$page" && ok "page loads the new main.js (?v=mtime)" || bad "main.js ?v"
curl -s -o "$REF/served.js" http://127.0.0.1/js/main.js && cmp -s "$REF/served.js" "$REF/t/var/www/html/js/main.js" \
  && ok "served main.js == $TARGET" || bad "served main.js"
curl -s -o "$REF/cur.json" http://127.0.0.1/json/currently.json && jq -e '(.temp|type=="number") and (.humidity|type=="number") and (.uvi|type=="number") and (.icon|test("^[0-9]{2}[dn]$")) and (.weather|length>0)' "$REF/cur.json" >/dev/null \
  && ok "currently.json has every field main.js reads" || bad "currently.json fields"
echo "RESULT: $([[ $fail -eq 0 ]] && echo PASS || echo FAIL)   (rollback: sudo bash $SRC/deploy/rollback-current-refresh.sh)"
exit $fail
