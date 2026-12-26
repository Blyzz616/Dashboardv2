#!/bin/bash
# Undo kiosk-watchdog.sh: stop and remove the watchdog + nightly timer, re-install BASE's main.js / layout-log.php
# (pinned, by git show). sudo bash rollback-kiosk-watchdog.sh   Then hard-reload the kiosk page.
set -euo pipefail
SRC=$(cd "$(dirname "$0")/.." && pwd); BASE=90279c5
[[ $EUID -eq 0 ]] || { echo "run with sudo"; exit 1; }
OWNER=$(stat -c %U "$SRC"); REF=$(mktemp -d); trap 'rm -rf "$REF"' EXIT
H=/home/jim; U=$H/.config/systemd/user
JU() { runuser -u jim -- env XDG_RUNTIME_DIR=/run/user/1000 DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/1000/bus "$@"; }
JU systemctl --user disable --now dashboard-watchdog.service dashboard-kiosk-nightly.timer 2>/dev/null || true
rm -f "$U/dashboard-watchdog.service" "$U/dashboard-kiosk-nightly.service" "$U/dashboard-kiosk-nightly.timer" \
      "$H/bin/dashboard-watchdog" "$H/bin/dashboard-kiosk-restart" /var/lib/dashboard/heartbeat.json
JU systemctl --user daemon-reload || true
for P in var/www/html/js/main.js var/www/html/php/layout-log.php; do
  mkdir -p "$REF/$(dirname "$P")"; runuser -u "$OWNER" -- git -C "$SRC" show "$BASE:$P" > "$REF/$P"
  install -o www-data -g www-data -m 644 "$REF/$P" "/$P"; cmp -s "$REF/$P" "/$P" && echo "ok   /$P == $BASE"
done
pgrep -u jim -f dashboard-watchdog >/dev/null && echo "WARN: a dashboard-watchdog process is still running" || echo "ok   watchdog stopped"
echo "rolled back; reload the kiosk page (ctrl+shift+r)"
