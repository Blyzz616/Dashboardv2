#!/bin/bash
# Flare fixes: canvas/viewport match + off-screen recycling (rain band), melt rule, throttle fix, kiosk-only reports
# (flare.js, main.js, main.css, layout-log.php). Run ON the dashboard:  sudo bash flare-fixes.sh
# Installs from the PINNED commit TARGET (git show), never the working tree. Live files must equal BASE.
# Rollback: sudo bash <repo>/deploy/rollback-flare-fixes.sh   (re-installs BASE's files, also pinned)
set -uo pipefail
SRC=$(cd "$(dirname "$0")/.." && pwd); BASE=ae2f5ee; TARGET=e8c2a81
TS=$(date +%Y%m%d-%H%M%S); BK=/home/jim/backups/flare-fixes-$TS
FILES=(var/www/html/js/flare.js var/www/html/js/main.js var/www/html/css/main.css var/www/html/php/layout-log.php)
die() { echo "ABORT: $*"; echo "RESULT: FAIL"; exit 1; }
[[ $EUID -eq 0 ]] || die "run with sudo"
OWNER=$(stat -c %U "$SRC"); REF=$(mktemp -d); trap 'rm -rf "$REF"' EXIT
show() { mkdir -p "$(dirname "$3")"; runuser -u "$OWNER" -- git -C "$SRC" show "$1:$2" > "$3" 2> "$REF/err" || die "git show $1:$2: $(head -2 "$REF/err")"; }
for P in "${FILES[@]}"; do show "$BASE" "$P" "$REF/base/$P"; show "$TARGET" "$P" "$REF/t/$P"; done
echo "installing from $TARGET ($(runuser -u "$OWNER" -- git -C "$SRC" log -1 --format=%s "$TARGET" | cut -c1-70))"
for P in "${FILES[@]}"; do cmp -s "$REF/base/$P" "/$P" || die "live /$P differs from $BASE (drift); nothing changed"; done
php -l "$REF/t/var/www/html/php/layout-log.php" >/dev/null || die "layout-log.php syntax"
install -d -m 700 -o jim -g jim "$BK"
tar -czf "$BK/html-$TS.tar.gz" -C / var/www/html usr/local/bin/dashboard && tar -tzf "$BK/html-$TS.tar.gz" >/dev/null || die "backup"
for P in "${FILES[@]}"; do cp -a "/$P" "$BK/"; done; echo "backup: $BK"
for P in "${FILES[@]}"; do install -o www-data -g www-data -m 644 "$REF/t/$P" "/$P"; done
fail=0; ok() { echo "ok   $*"; }; bad() { echo "FAIL $*"; fail=1; }
for P in "${FILES[@]}"; do cmp -s "$REF/t/$P" "/$P" && ok "/$P == $TARGET" || bad "/$P != $TARGET"; done
curl -s -o "$REF/page.html" http://127.0.0.1/
for A in js/flare.js js/main.js css/main.css; do
  grep -q "$A?v=$(stat -c %Y /var/www/html/$A)" "$REF/page.html" && ok "page loads the new $A (?v=mtime)" || bad "$A ?v"
done
curl -s -o "$REF/served.js" http://127.0.0.1/js/flare.js && cmp -s "$REF/served.js" "$REF/t/var/www/html/js/flare.js" \
  && ok "served flare.js == $TARGET" || bad "served flare.js"
code=$(curl -s -o /dev/null -w "%{http_code}" -X POST --data '{"reason":"heartbeat","how":"frame","flare":{"fps":24,"throttled":0,"off":false}}' http://127.0.0.1/php/layout-log.php)
[[ $code == 204 ]] && grep -q '"flare"' /var/lib/dashboard/heartbeat.json && ok "heartbeat endpoint 204, keeps flare state" || bad "heartbeat endpoint ($code)"
echo "RESULT: $([[ $fail -eq 0 ]] && echo PASS || echo FAIL)   (rollback: sudo bash $SRC/deploy/rollback-flare-fixes.sh)"
exit $fail
