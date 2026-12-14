#!/bin/bash
# Work item 7: waxing/waning chevron on the moon phase image.  Run ON the dashboard:  sudo bash moon-chevron.sh
# Rollback: sudo bash rollback-moon-chevron.sh /home/jim/backups/moon-chevron-<TS>
set -uo pipefail
SRC=$(cd "$(dirname "$0")/.." && pwd); BASE=6e87ea7      # commit live now
WEB=/var/www/html; TS=$(date +%Y%m%d-%H%M%S); BK=/home/jim/backups/moon-chevron-$TS
CHANGED=(var/www/html/index.php var/www/html/js/main.js var/www/html/js/moon.js var/www/html/css/main.css var/www/html/img/moon/lit.json)
NEW=()
die() { echo "ABORT: $*"; echo "RESULT: FAIL"; exit 1; }
[[ $EUID -eq 0 ]] || die "run with sudo"
OWNER=$(stat -c %U "$SRC"); g() { runuser -u "$OWNER" -- git -C "$SRC" "$@"; }

# ---- 0. Drift check ----
REF=$(mktemp -d); trap 'rm -rf "$REF"' EXIT
for p in "${CHANGED[@]}"; do
  g show "$BASE:$p" > "$REF/f" 2> "$REF/err" || die "git show $BASE:$p failed (not drift): $(head -2 "$REF/err")"
  cmp -s "$REF/f" "/$p" || die "live /$p differs from $BASE (drift); nothing changed"
done

# ---- 1. Backup ----
install -d -m 700 "$BK"
tar -czf "$BK/html-$TS.tar.gz" -C / var/www/html usr/local/bin/dashboard home/jim/bin && tar -tzf "$BK/html-$TS.tar.gz" >/dev/null || die "backup"
for p in "${CHANGED[@]}"; do cp -a "/$p" "$BK/"; done; echo "backup: $BK"

# ---- 2. Checks ----
php -l "$SRC/var/www/html/index.php" >/dev/null || die "php -l index.php"
jq -e '(.lit | length == 100) and (.term_x | length == 100) and .disk.r > 0' "$SRC/var/www/html/img/moon/lit.json" >/dev/null || die "lit.json invalid"

# ---- 3. Install ----
for p in "${CHANGED[@]}"; do install -o www-data -g www-data -m 644 "$SRC/$p" "/$p"; done

# ---- 4. Verify ----
fail=0; ok() { echo "ok   $*"; }; bad() { echo "FAIL $*"; fail=1; }
ELOG=/var/log/apache2/error.log; L0=$(wc -l < $ELOG)
for p in "${CHANGED[@]}"; do cmp -s "$SRC/$p" "/$p" || bad "/$p != repo"; done; ok "installed files == repo"
page=$(curl -s http://127.0.0.1/)
grep -q 'id="moon-chevron"' <<<"$page" && grep -q 'id="moon-chevron-line"' <<<"$page" && ok "page has the chevron overlay" || bad "chevron overlay missing"
img=$(grep -oE 'id="moon-phase-img" src="img/moon/[0-9]{2}\.png"' <<<"$page" | grep -oE '[0-9]{2}\.png')
[[ -n $img && -f $WEB/img/moon/$img ]] && ok "first-paint phase image: $img" || bad "phase image tag/file"
for u in js/moon.js js/vendor/suncalc.js img/moon/lit.json; do c=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1/$u"); [[ $c == 200 ]] || bad "$u -> $c"; done; ok "assets served"
# run the deployed JS once with the live location (location itself is not printed)
res=$(runuser -u "$OWNER" -- bash -c 'f=$(mktemp --suffix=.js); { echo "var window = globalThis;"; cat '"$WEB"'/js/vendor/suncalc.js '"$WEB"'/js/moon.js;
  echo "const F = JSON.parse(new TextDecoder().decode(imports.gi.GLib.file_get_contents(\"'"$WEB"'/json/full.json\")[1]));";
  echo "const T = JSON.parse(new TextDecoder().decode(imports.gi.GLib.file_get_contents(\"'"$WEB"'/img/moon/lit.json\")[1]));";
  echo "const s = DashMoon.state(new Date(), F.lat, F.lon, T); const f = (d) => d ? d.toTimeString().slice(0,5) : \"-\";";
  echo "const c = s.chevron; print(\`alt \${s.alt.toFixed(1)} deg, illum \${(100*s.fraction).toFixed(1)}% \${s.waxing ? \"waxing\" : \"waning\"}, image \${s.image}, chevron \${c.visible ? c.tone + \" at x=\" + c.x.toFixed(1) + \" (terminator \" + c.termX.toFixed(1) + \"), pointing \" + c.dir : \"hidden: \" + c.reason}\`);"; } > $f; gjs $f; rm -f $f' 2>&1)
[[ $res == alt* ]] && ok "moon model now: $res" || bad "moon model: $res"
new=$(tail -n +$((L0+1)) $ELOG | grep -iE 'php (fatal|parse|warning|notice)' | grep -v wind_direction)
[[ -z $new ]] && ok "no new PHP errors (excl. known \$wind_direction)" || { bad "new PHP errors:"; echo "$new"; }
echo "RESULT: $([[ $fail -eq 0 ]] && echo PASS || echo FAIL)   (rollback: sudo bash $SRC/deploy/rollback-moon-chevron.sh $BK)"
exit $fail
