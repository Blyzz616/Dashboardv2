#!/bin/bash
# Weather flare (item 9): frost image / rain / snow / leaves behind all content. Run ON the dashboard: sudo bash flare.sh
# Needs holiday-centre deployed first (live main.css + index.php must equal BASE).
# Off switch without a deploy: php/flare.local.json {"enabled": false} (template php/flare.example.json), or ?flare=off.
# Rollback: sudo bash <repo>/deploy/rollback-flare.sh /home/jim/backups/flare-<TS>
set -uo pipefail
SRC=$(cd "$(dirname "$0")/.." && pwd); BASE=58e7b1e
TS=$(date +%Y%m%d-%H%M%S); BK=/home/jim/backups/flare-$TS
CHANGED=(var/www/html/index.php var/www/html/css/main.css)
NEW=(var/www/html/js/flare.js var/www/html/php/flare.php var/www/html/php/flare.example.json var/www/html/img/flare/frost.png)
die() { echo "ABORT: $*"; echo "RESULT: FAIL"; exit 1; }
[[ $EUID -eq 0 ]] || die "run with sudo"

# --- drift / preconditions: nothing changed yet ---
OWNER=$(stat -c %U "$SRC"); REF=$(mktemp -d); trap 'rm -rf "$REF"' EXIT
for P in "${CHANGED[@]}"; do
  runuser -u "$OWNER" -- git -C "$SRC" show "$BASE:$P" > "$REF/f" 2> "$REF/err" || die "git show failed (not drift): $(head -2 "$REF/err")"
  cmp -s "$REF/f" "/$P" || die "live /$P differs from $BASE (drift, or holiday-centre not deployed yet); nothing changed"
done
for P in "${NEW[@]}"; do [[ ! -e /$P ]] || cmp -s "$SRC/$P" "/$P" || die "/$P exists and differs from the repo"; done
for P in var/www/html/index.php var/www/html/php/flare.php; do php -l "$SRC/$P" >/dev/null || die "php -l $P"; done
python3 -I -c 'import json,sys; json.load(open(sys.argv[1]))' "$SRC/var/www/html/php/flare.example.json" || die "flare.example.json is not valid JSON"
[[ $(head -c 8 "$SRC/var/www/html/img/flare/frost.png" | od -An -tx1 | tr -d ' \n') == 89504e470d0a1a0a ]] || die "frost.png is not a PNG"

# --- backup ---
install -d -m 700 -o jim -g jim "$BK"
tar -czf "$BK/html-$TS.tar.gz" -C / var/www/html usr/local/bin/dashboard && tar -tzf "$BK/html-$TS.tar.gz" >/dev/null || die "backup"
for P in "${CHANGED[@]}"; do cp -a "/$P" "$BK/"; done
for P in "${NEW[@]}"; do [[ -e /$P ]] || echo "/$P" >> "$BK/absent-before.txt"; done
echo "backup: $BK"

# --- install (new files first, the page last, so the page never references a missing file) ---
install -d -o www-data -g www-data -m 755 /var/www/html/img/flare
for P in "${NEW[@]}" var/www/html/css/main.css var/www/html/index.php; do install -o www-data -g www-data -m 644 "$SRC/$P" "/$P"; done

# --- verify ---
fail=0; ok() { echo "ok   $*"; }; bad() { echo "FAIL $*"; fail=1; }
for P in "${CHANGED[@]}" "${NEW[@]}"; do cmp -s "$SRC/$P" "/$P" && ok "/$P == repo" || bad "/$P != repo"; done
php -l /var/www/html/index.php >/dev/null && ok "php -l index.php" || bad "php -l index.php"
page=$(curl -s http://127.0.0.1/)
grep -q "js/flare.js?v=$(stat -c %Y /var/www/html/js/flare.js)" <<<"$page" && ok "page loads js/flare.js?v=mtime" || bad "page lacks flare.js"
grep -q 'id="flare-frost" class="flare-layer flare-frost"' <<<"$page" && grep -q 'id="flare-fx"' <<<"$page" && ok "page has the flare layers" || bad "flare layers missing"
grep -q "css/main.css?v=$(stat -c %Y /var/www/html/css/main.css)" <<<"$page" && ok "page references the new main.css" || bad "main.css ?v not updated"
j=$(curl -s http://127.0.0.1/php/flare.php)
python3 -I -c 'import json,sys; d=json.loads(sys.argv[1]); sys.exit(0 if "enabled" in d and "effects" in d else 1)' "$j" && ok "php/flare.php: $j" || bad "php/flare.php: $j"
read -r code ctype < <(curl -s -o /dev/null -w '%{http_code} %{content_type}\n' http://127.0.0.1/img/flare/frost.png)
[[ $code == 200 && $ctype == image/png ]] && ok "img/flare/frost.png served ($code $ctype)" || bad "frost.png: $code $ctype"
c=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1/php/flare.local.json)
[[ $c == 403 || $c == 404 ]] && ok "php/flare.local.json not served over HTTP ($c)" || bad "php/flare.local.json HTTP $c"
echo "RESULT: $([[ $fail -eq 0 ]] && echo PASS || echo FAIL)   (rollback: sudo bash $SRC/deploy/rollback-flare.sh $BK)"
exit $fail
