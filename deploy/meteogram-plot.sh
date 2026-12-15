#!/bin/bash
# Item 13: meteogram without the wind panel, plot stretched 1.6x, viewBox. Run ON the dashboard, after 06:00 (the night
# shade blanks the screen 22:00-06:00 and the script takes the real-display before shot first):
#   sudo bash meteogram-plot.sh
# Installs yr.sh from the PINNED commit TARGET (git show), never the working tree. Live yr.sh must equal BASE.
# Runs yr.sh once, checks the new yr.svg, reloads the kiosk page and waits for its 2b layout record.
# Rollback: sudo bash <repo>/deploy/rollback-meteogram-plot.sh   (re-installs BASE's yr.sh and runs it)
set -uo pipefail
SRC=$(cd "$(dirname "$0")/.." && pwd); BASE=6d31554; TARGET=7cc5c9f
TS=$(date +%Y%m%d-%H%M%S); BK=/home/jim/backups/meteogram-plot-$TS; T0=$(date +%s)
P=usr/local/bin/dashboard/yr.sh; SVG=/var/www/html/img/yr.svg; LAY=/var/lib/dashboard/layout-latest.json
die() { echo "ABORT: $*"; echo "RESULT: FAIL"; exit 1; }
[[ $EUID -eq 0 ]] || die "run with sudo"
OWNER=$(stat -c %U "$SRC"); REF=$(mktemp -d); trap 'rm -rf "$REF"' EXIT
show() { mkdir -p "$(dirname "$3")"; runuser -u "$OWNER" -- git -C "$SRC" show "$1:$2" > "$3" 2> "$REF/err" || die "git show $1:$2: $(head -2 "$REF/err")"; }
show "$BASE" "$P" "$REF/base"; show "$TARGET" "$P" "$REF/t"
echo "installing from $TARGET ($(runuser -u "$OWNER" -- git -C "$SRC" log -1 --format=%s "$TARGET" | cut -c1-70))"
cmp -s "$REF/base" "/$P" || die "live /$P differs from $BASE (drift); nothing changed"
bash -n "$REF/t" || die "bash -n yr.sh"

# --- before shot of the real display (fails on a blank screen, e.g. the night shade) ---
out=$(runuser -u jim -- /home/jim/bin/shot meteogram-before 2>&1) || die "before shot failed (night shade 22:00-06:00?): $(tail -1 <<<"$out"); nothing changed"
echo "before: $(tail -1 <<<"$out")"

# --- backup ---
install -d -m 700 -o jim -g jim "$BK"
tar -czf "$BK/html-$TS.tar.gz" -C / var/www/html usr/local/bin/dashboard && tar -tzf "$BK/html-$TS.tar.gz" >/dev/null || die "backup"
cp -a "/$P" "$SVG" "$BK/"; echo "backup: $BK"

# --- install + run once ---
install -o root -g root -m 754 "$REF/t" "/$P"
fail=0; ok() { echo "ok   $*"; }; bad() { echo "FAIL $*"; fail=1; }
cmp -s "$REF/t" "/$P" && ok "/$P == $TARGET (root:root 754)" || bad "/$P != $TARGET"
timeout 90 bash "/$P"; rc=$?
[[ $rc -eq 0 ]] && ok "yr.sh rc=0" || bad "yr.sh rc=$rc (journalctl -t dashboard-yr); the last good yr.svg stays"
S="/*[local-name()='svg']"; G="$S/*[local-name()='g']"
[[ $(stat -c %Y "$SVG") -ge $T0 ]] && ok "yr.svg rewritten ($(stat -c %s "$SVG") bytes, $(stat -c %U:%G "$SVG"))" || bad "yr.svg not rewritten"
[[ $(xmlstarlet sel -t -v "$S/@viewBox" "$SVG") == "0 0 782 250" && $(xmlstarlet sel -t -v "$S/@height" "$SVG") == 250 ]] \
  && ok "viewBox 0 0 782 250, height 250" || bad "viewBox/height"
[[ $(xmlstarlet sel -t -v "count($G/*[local-name()='g'])" "$SVG") == 3 ]] && ok "3 groups (days, hours, plot): wind panel gone" || bad "group count"
n=$(xmlstarlet sel -t -v "count(//*[@transform='scale(1 1.6)'])" "$SVG"); [[ $n -ge 100 ]] && ok "$n plot elements stretched 1.6x" || bad "stretched elements: $n"
ls -A /var/www/html/img | grep -q '^\.yr\.' && bad "yr.sh temp dir left behind" || ok "no yr.sh temp leftovers"
# Fetch to a file first: with pipefail, 'curl | grep -q' fails at random on a file this size (116 KB > the 64 KB pipe
# buffer): grep exits at the first match and curl gets EPIPE (exit 23). That was the 2026-12-15 'FAIL served yr.svg'.
curl -sf -o "$REF/served.svg" http://127.0.0.1/img/yr.svg && grep -q 'viewBox="0 0 782 250"' "$REF/served.svg" \
  && ok "served yr.svg is the new one" || bad "served yr.svg"

# --- reload the kiosk page and wait for its layout record (work item 2b) ---
DISPLAY=; XAUTHORITY=; env_line=$(runuser -u jim -- /home/jim/bin/shot --env) && eval "$env_line"
w=$([[ -n $DISPLAY ]] && runuser -u jim -- env DISPLAY="$DISPLAY" XAUTHORITY="$XAUTHORITY" xdotool search --name "Dashboard — Mozilla Firefox" | head -1)
if [[ -n $w ]]; then
  runuser -u jim -- env DISPLAY="$DISPLAY" XAUTHORITY="$XAUTHORITY" xdotool windowactivate --sync "$w" key --clearmodifiers ctrl+shift+r
  for _ in $(seq 20); do
    sleep 3
    [[ $(stat -c %Y "$LAY" 2>/dev/null || echo 0) -ge $T0 ]] && jq -e '.svg.viewBox == "0 0 782 250" and .content != null' "$LAY" >/dev/null 2>&1 && break
  done
  if jq -e '.svg.viewBox == "0 0 782 250" and .content != null' "$LAY" >/dev/null 2>&1 && [[ $(stat -c %Y "$LAY") -ge $T0 ]]; then
    ok "kiosk layout record: $(jq -c '{reason, object, content, top_row, clock}' "$LAY")"
    jq -e '[.content_overflow[]] | any | not' "$LAY" >/dev/null && ok "no content_overflow flags" || bad "content_overflow: $(jq -c .content_overflow "$LAY")"
  else bad "no new layout record from the kiosk within 60 s"; fi
else bad "kiosk Firefox window not found (not reloaded)"; fi
echo "RESULT: $([[ $fail -eq 0 ]] && echo PASS || echo FAIL)   (rollback: sudo bash $SRC/deploy/rollback-meteogram-plot.sh)"
exit $fail
