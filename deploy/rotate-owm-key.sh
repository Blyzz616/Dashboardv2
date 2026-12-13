#!/bin/bash
# Rotate the OpenWeatherMap API key in /usr/local/bin/dashboard/config.local.sh.
# The new key is read from STDIN (never argv, never printed). Usage (one line, run as jim):
#   read -rsp 'New OWM key: ' K; echo; printf '%s\n' "$K" | sudo bash ~/dashboard-deploy/Dashboardv2/deploy/rotate-owm-key.sh; unset K
# Steps: validate format -> test the key against One Call 3.0 (key passed to curl via stdin config,
# not argv) -> back up config -> swap APP_ID -> run call.sh -> verify fresh data -> auto-restore on failure.
set -uo pipefail
CFG=/usr/local/bin/dashboard/config.local.sh
CALL=/usr/local/bin/dashboard/call.sh
FULL=/var/www/html/json/full.json
TS=$(date +%Y%m%d-%H%M%S); BK=/home/jim/backups/owm-rotate-$TS
die() { echo "FAIL: $*"; echo "RESULT: FAIL"; exit 1; }
[[ $EUID -eq 0 ]] || die "run with sudo"
[[ -t 0 ]] && die "pipe the key on stdin (see usage); refusing to read it from a terminal argument"

IFS= read -r NEW || true
NEW=${NEW//[[:space:]]/}
[[ $NEW =~ ^[0-9a-f]{32}$ ]] || die "key is not 32 lowercase hex chars"

# shellcheck disable=SC1090
source "$CFG"
[[ $NEW != "$APP_ID" ]] || die "new key equals the current key"

# 1. Test the new key before touching anything (URL incl. key fed to curl via -K stdin)
code=$(printf 'url = "https://api.openweathermap.org/data/3.0/onecall?lat=%s&lon=%s&exclude=minutely,hourly,daily,alerts&units=metric&appid=%s"\n' "$LAT" "$LON" "$NEW" \
       | curl -s -o /tmp/owm-test.$$ -w '%{http_code}' -K -)
body_ok=$(jq -e '.current.dt' /tmp/owm-test.$$ >/dev/null 2>&1 && echo yes || echo no)
msg=$(jq -r '.message // empty' /tmp/owm-test.$$ 2>/dev/null); rm -f /tmp/owm-test.$$
[[ $code == 200 && $body_ok == yes ]] || die "new key rejected by One Call 3.0 (HTTP $code${msg:+: $msg}). New keys can take up to ~2 h to activate; nothing changed"
echo "ok   new key accepted by One Call 3.0"

# 2. Backup (root-only: contains secrets)
install -d -m 700 "$BK"
cp -a "$CFG" "$BK/config.local.sh"
echo "ok   backup: $BK/config.local.sh"

# 3. Swap APP_ID (same owner/mode, atomic)
{ grep -v '^APP_ID=' "$CFG"; printf 'APP_ID=%q\n' "$NEW"; } > "$CFG.new"
chown root:root "$CFG.new"; chmod 600 "$CFG.new"
bash -n "$CFG.new" || { rm -f "$CFG.new"; die "generated config fails bash -n; nothing changed"; }
mv "$CFG.new" "$CFG"
( source "$CFG"; [[ $APP_ID == "$NEW" ]] ) || die "APP_ID not set as expected"
echo "ok   APP_ID replaced in config.local.sh"

# 4. Run call.sh now and verify fresh data
before=$(jq -r '.current.dt // 0' "$FULL" 2>/dev/null || echo 0)
m_before=$(stat -c %Y "$FULL" 2>/dev/null || echo 0)
sleep 1
bash "$CALL" >/dev/null 2>&1
after=$(jq -r '.current.dt // 0' "$FULL" 2>/dev/null || echo 0)
m_after=$(stat -c %Y "$FULL" 2>/dev/null || echo 0)
if [[ $m_after -gt $m_before && $after =~ ^[0-9]+$ && $after -gt 0 && $after -ge $before ]] && jq -e '.current and .hourly and .daily' "$FULL" >/dev/null 2>&1; then
  echo "ok   call.sh: full.json valid, current.dt $(date -d @"$after" '+%F %T %Z') (was $(date -d @"$before" '+%T'))"
else
  cp -a "$BK/config.local.sh" "$CFG"; bash "$CALL" >/dev/null 2>&1
  die "call.sh did not produce valid data with the new key; old config restored and call.sh re-run"
fi
echo "RESULT: PASS   (old key is still valid at OWM until you delete it there)"
