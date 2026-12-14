#!/bin/bash
# Weather flare (item 9): frost image / rain / snow / leaves behind all content. Run ON the dashboard: sudo bash flare.sh
# Installs from the PINNED commit TARGET (git show TARGET:path), never from the working tree, so the branch checked out
# in the deploy copy cannot change what gets installed.
# Drift check: live index.php + main.css must equal BASE, or already equal TARGET. main.css does: holiday-centre.sh
# (2026-12-14 13:13) installed it from a working tree that had flare checked out (BASE + flare rules, inert without
# the flare elements in index.php).
# Off switch without a deploy: php/flare.local.json {"enabled": false} (template php/flare.example.json), or ?flare=off.
# Rollback: sudo bash <repo>/deploy/rollback-flare.sh /home/jim/backups/flare-<TS>
set -uo pipefail
SRC=$(cd "$(dirname "$0")/.." && pwd); BASE=58e7b1e; TARGET=2f56011
TS=$(date +%Y%m%d-%H%M%S); BK=/home/jim/backups/flare-$TS
CHANGED=(var/www/html/index.php var/www/html/css/main.css)
NEW=(var/www/html/js/flare.js var/www/html/php/flare.php var/www/html/php/flare.example.json var/www/html/img/flare/frost.png)
die() { echo "ABORT: $*"; echo "RESULT: FAIL"; exit 1; }
[[ $EUID -eq 0 ]] || die "run with sudo"

# --- extract BASE and TARGET files from git (nothing changed yet) ---
OWNER=$(stat -c %U "$SRC"); REF=$(mktemp -d); trap 'rm -rf "$REF"' EXIT
show() {  # show <commit> <path> <out>
  mkdir -p "$(dirname "$3")"
  runuser -u "$OWNER" -- git -C "$SRC" show "$1:$2" > "$3" 2> "$REF/err" || die "git show $1:$2 failed: $(head -2 "$REF/err")"
}
for P in "${CHANGED[@]}"; do show "$BASE" "$P" "$REF/base/$P"; done
for P in "${CHANGED[@]}" "${NEW[@]}"; do show "$TARGET" "$P" "$REF/t/$P"; done
echo "installing from $TARGET ($(runuser -u "$OWNER" -- git -C "$SRC" log -1 --format=%s "$TARGET" | cut -c1-70))"

# --- drift / preconditions ---
for P in "${CHANGED[@]}"; do
  if cmp -s "$REF/base/$P" "/$P"; then echo "pre  /$P == $BASE"
  elif cmp -s "$REF/t/$P" "/$P"; then echo "pre  /$P already == $TARGET"
  else die "live /$P equals neither $BASE nor $TARGET (drift); nothing changed"; fi
done
for P in "${NEW[@]}"; do [[ ! -e /$P ]] || cmp -s "$REF/t/$P" "/$P" || die "/$P exists and differs from $TARGET"; done
for P in var/www/html/index.php var/www/html/php/flare.php; do php -l "$REF/t/$P" >/dev/null || die "php -l $P"; done
python3 -I -c 'import json,sys; json.load(open(sys.argv[1]))' "$REF/t/var/www/html/php/flare.example.json" || die "flare.example.json is not valid JSON"
[[ $(head -c 8 "$REF/t/var/www/html/img/flare/frost.png" | od -An -tx1 | tr -d ' \n') == 89504e470d0a1a0a ]] || die "frost.png is not a PNG"

# --- backup ---
install -d -m 700 -o jim -g jim "$BK"
tar -czf "$BK/html-$TS.tar.gz" -C / var/www/html usr/local/bin/dashboard && tar -tzf "$BK/html-$TS.tar.gz" >/dev/null || die "backup"
for P in "${CHANGED[@]}"; do cp -a "/$P" "$BK/"; done
for P in "${NEW[@]}"; do [[ -e /$P ]] || echo "/$P" >> "$BK/absent-before.txt"; done
echo "$TARGET" > "$BK/target.txt"
echo "backup: $BK"

# --- install (new files first, the page last, so the page never references a missing file) ---
install -d -o www-data -g www-data -m 755 /var/www/html/img/flare
for P in "${NEW[@]}" var/www/html/css/main.css var/www/html/index.php; do install -o www-data -g www-data -m 644 "$REF/t/$P" "/$P"; done

# --- verify ---
fail=0; ok() { echo "ok   $*"; }; bad() { echo "FAIL $*"; fail=1; }
for P in "${CHANGED[@]}" "${NEW[@]}"; do cmp -s "$REF/t/$P" "/$P" && ok "/$P == $TARGET" || bad "/$P != $TARGET"; done
php -l /var/www/html/index.php >/dev/null && ok "php -l index.php" || bad "php -l index.php"
page=$(curl -s http://127.0.0.1/)
grep -q "js/flare.js?v=$(stat -c %Y /var/www/html/js/flare.js)" <<<"$page" && ok "page loads js/flare.js?v=mtime" || bad "page lacks flare.js"
grep -q 'id="flare-frost" class="flare-layer flare-frost"' <<<"$page" && grep -q 'id="flare-fx"' <<<"$page" && ok "page has the flare layers" || bad "flare layers missing"
grep -q "css/main.css?v=$(stat -c %Y /var/www/html/css/main.css)" <<<"$page" && ok "page references main.css?v=$(stat -c %Y /var/www/html/css/main.css)" || bad "main.css ?v mismatch"
curl -s http://127.0.0.1/css/main.css | grep -q 'flare-frost.loaded' && ok "served main.css has the frost rules" || bad "served main.css lacks the frost rules"
j=$(curl -s http://127.0.0.1/php/flare.php)
python3 -I -c 'import json,sys; d=json.loads(sys.argv[1]); sys.exit(0 if "enabled" in d and "effects" in d else 1)' "$j" && ok "php/flare.php: $j" || bad "php/flare.php: $j"
read -r code ctype < <(curl -s -o /dev/null -w '%{http_code} %{content_type}\n' http://127.0.0.1/img/flare/frost.png)
[[ $code == 200 && $ctype == image/png ]] && ok "img/flare/frost.png served ($code $ctype)" || bad "frost.png: $code $ctype"
c=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1/php/flare.local.json)
[[ $c == 403 || $c == 404 ]] && ok "php/flare.local.json not served over HTTP ($c)" || bad "php/flare.local.json HTTP $c"
echo "RESULT: $([[ $fail -eq 0 ]] && echo PASS || echo FAIL)   (rollback: sudo bash $SRC/deploy/rollback-flare.sh $BK)"
exit $fail
