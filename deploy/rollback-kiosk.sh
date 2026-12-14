#!/bin/bash
# Undo kiosk.sh: sudo bash rollback-kiosk.sh /home/jim/backups/kiosk-<TS>
# Restores the GDM config (no auto-login), removes/restores the launcher, autostart entry and Firefox user.js.
# Does not restart gdm3 (that would end a running session); takes effect at the next boot/login.
set -euo pipefail
BK=${1:?backup dir}
[[ $EUID -eq 0 ]] || { echo "run with sudo"; exit 1; }
[[ -f $BK/custom.conf && -f $BK/profile.txt ]] || { echo "missing backup files in $BK"; exit 1; }
H=/home/jim; PROF=$(cat "$BK/profile.txt")
[[ -f $BK/shot ]] && install -o jim -g jim -m 755 "$BK/shot" "$H/bin/shot"
install -o root -g root -m 644 "$BK/custom.conf" /etc/pop-os/gdm3/custom.conf
for f in "$H/bin/dashboard-kiosk" "$H/.config/autostart/dashboard-kiosk.desktop" "$H/.mozilla/firefox/$PROF/user.js"; do
  b="$BK/$(basename "$f")"
  if [[ -e $b ]]; then cp -a "$b" "$f"; else rm -f "$f"; fi
done
echo "rolled back from $BK (gdm auto-login off at next boot; kiosk Firefox, if running, keeps running until logout)"
