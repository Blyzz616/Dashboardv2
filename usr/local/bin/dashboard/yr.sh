#!/bin/bash

# Get yr.no meteogram, restyle it for the dark dashboard and publish it as img/yr.svg.
# download -> validate -> transform -> validate -> atomic mv. On any failure the last good
# yr.svg stays in place (the front end only falls back to forecast.svg if yr.svg is missing).

# Secrets/site settings live in config.local.sh (NOT committed; see config.example.sh)
CONFIG="${DASHBOARD_CONFIG:-/usr/local/bin/dashboard/config.local.sh}"
[[ -r "$CONFIG" ]] || { echo "missing $CONFIG" >&2; exit 1; }
# shellcheck source=config.example.sh
source "$CONFIG"
set -uo pipefail

IMG=/var/www/html/img
OUT=$IMG/yr.svg
RAW_OUT=$IMG/metrogram.svg           # last good raw download, kept for debugging
# Temp dir next to the target: same filesystem, so the final mv is an atomic rename.
WORK=$(mktemp -d "$IMG/.yr.XXXXXX") || exit 1
trap 'rm -rf "$WORK"' EXIT
fail() { logger -t dashboard-yr "$*; keeping last good yr.svg"; echo "yr.sh: $*" >&2; exit 1; }

# An SVG we accept: well-formed XML, <svg> root, non-trivial size, real drawing content.
valid_svg() {
  local f=$1 min_bytes=$2
  [[ -s $f && $(stat -c %s "$f") -ge $min_bytes ]] || return 1
  xmlstarlet val -q -w "$f" || return 1
  [[ $(xmlstarlet sel -t -v "local-name(/*)" "$f" 2>/dev/null) == svg ]] || return 1
  [[ $(xmlstarlet sel -t -v "count(//*[local-name()='path' or local-name()='rect' or local-name()='line'])" "$f" 2>/dev/null) -ge 20 ]]
}

curl -fsS --max-time 30 "https://www.yr.no/en/content/${YR_LOCATION}/meteogram.svg" -o "$WORK/raw.svg" \
  || fail "download failed"
valid_svg "$WORK/raw.svg" 10000 || fail "downloaded file is not a valid meteogram SVG ($(stat -c %s "$WORK/raw.svg" 2>/dev/null || echo 0) bytes)"

xmlstarlet ed \
  -d "/*[local-name()='svg']/*[
        not(
          local-name()='style'
          or
          (local-name()='g' and not(following-sibling::*[local-name()='g']))
        )
      ]" \
  -d "/*[local-name()='svg']/*[local-name()='g']/*[local-name()='g'][last()]" \
  -d "/*[local-name()='svg']/*[local-name()='g']/@transform" \
  -u "/*[local-name()='svg']/@style" -v "background-color:transparent" \
  "$WORK/raw.svg" > "$WORK/final.svg" || fail "xmlstarlet transform failed"
sed -i 's/c3d0d8/444444/g' "$WORK/final.svg"
sed -i 's/56616c\"/662222\" stroke-dasharray=\"4, 3\"/g' "$WORK/final.svg"
sed -i -E '/\.(location-header|served-by-header|legend-label)[[:space:]]*\{/,/\}/d' "$WORK/final.svg"
sed -i -E 's/#ffffff/transparent/' "$WORK/final.svg"
valid_svg "$WORK/final.svg" 10000 || fail "transformed SVG failed validation"

chown www-data:www-data "$WORK/raw.svg" "$WORK/final.svg"
chmod 644 "$WORK/raw.svg" "$WORK/final.svg"
mv -f "$WORK/raw.svg" "$RAW_OUT"
mv -f "$WORK/final.svg" "$OUT"
