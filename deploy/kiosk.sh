#!/bin/bash
# True kiosk mode: GDM auto-login for jim + Firefox --kiosk autostart (restarted if it exits) + no lock/blank/banners.
# Run ON the dashboard: sudo bash kiosk.sh
# Restarts gdm3 to log in right away ONLY if nobody is logged in on the screen (login greeter showing).
# Rollback: sudo bash <repo>/deploy/rollback-kiosk.sh /home/jim/backups/kiosk-<TS>
set -uo pipefail
SRC=$(cd "$(dirname "$0")/.." && pwd)
TS=$(date +%Y%m%d-%H%M%S); BK=/home/jim/backups/kiosk-$TS; T0=$(date +%s)
GDM=$(readlink -f /etc/gdm3/custom.conf)                       # Pop!_OS: -> /etc/pop-os/gdm3/custom.conf (conffile)
GDM_PRISTINE=4b4ee4a822a0dfb5f55d8f543b9989bb                   # pop-default-settings' shipped md5 (= live before this)
H=/home/jim; FFDIR=$H/.mozilla/firefox
die() { echo "ABORT: $*"; echo "RESULT: FAIL"; exit 1; }
[[ $EUID -eq 0 ]] || die "run with sudo"
[[ $GDM == /etc/pop-os/gdm3/custom.conf ]] || die "unexpected GDM config path $GDM"

# --- drift / preconditions: nothing changed yet ---
sum=$(md5sum < "$GDM" | cut -d' ' -f1)
[[ $sum == "$GDM_PRISTINE" ]] || cmp -s "$SRC/etc/pop-os/gdm3/custom.conf" "$GDM" || die "$GDM is neither the shipped file nor the repo version (drift)"
PROF=$(awk -F= '/^Default=/{print $2; exit}' "$FFDIR/installs.ini" 2>/dev/null)
[[ -n $PROF && -d $FFDIR/$PROF ]] || die "cannot find the default Firefox profile in installs.ini"
for pair in "home/jim/bin/dashboard-kiosk:$H/bin/dashboard-kiosk" \
            "home/jim/.config/autostart/dashboard-kiosk.desktop:$H/.config/autostart/dashboard-kiosk.desktop" \
            "home/jim/kiosk/user.js:$FFDIR/$PROF/user.js"; do
  s=${pair%%:*}; d=${pair#*:}
  [[ ! -e $d ]] || cmp -s "$SRC/$s" "$d" || die "$d exists and differs from the repo; not overwriting"
done
bash -n "$SRC/home/jim/bin/dashboard-kiosk" || die "launcher syntax"

# --- backup ---
install -d -m 700 -o jim -g jim "$BK"
cp -a "$GDM" "$BK/custom.conf"
for f in "$H/bin/dashboard-kiosk" "$H/.config/autostart/dashboard-kiosk.desktop" "$FFDIR/$PROF/user.js"; do
  [[ -e $f ]] && cp -a "$f" "$BK/" || echo "$f" >> "$BK/absent-before.txt"
done
echo "$PROF" > "$BK/profile.txt"
echo "backup: $BK"

# --- install ---
install -o root -g root -m 644 "$SRC/etc/pop-os/gdm3/custom.conf" "$GDM"
install -o jim -g jim -m 755 "$SRC/home/jim/bin/dashboard-kiosk" "$H/bin/dashboard-kiosk"
install -d -o jim -g jim -m 755 "$H/.config/autostart"
install -o jim -g jim -m 644 "$SRC/home/jim/.config/autostart/dashboard-kiosk.desktop" "$H/.config/autostart/dashboard-kiosk.desktop"
install -o jim -g jim -m 644 "$SRC/home/jim/kiosk/user.js" "$FFDIR/$PROF/user.js"

# --- verify files ---
fail=0; ok() { echo "ok   $*"; }; bad() { echo "FAIL $*"; fail=1; }
[[ $(readlink -f /etc/gdm3/custom.conf) == "$GDM" ]] && ok "custom.conf symlink intact" || bad "custom.conf symlink changed"
cmp -s "$SRC/etc/pop-os/gdm3/custom.conf" "$GDM" && ok "GDM config == repo" || bad "GDM config != repo"
awk '/^\[daemon\]/{d=1;next} /^\[/{d=0} d&&/^AutomaticLoginEnable=true$/{a=1} d&&/^AutomaticLogin=jim$/{b=1} d&&/^WaylandEnable=false$/{w=1} END{exit !(a&&b&&w)}' "$GDM" \
  && ok "[daemon] AutomaticLoginEnable=true, AutomaticLogin=jim, WaylandEnable=false" || bad "GDM [daemon] keys"
cmp -s "$SRC/home/jim/bin/dashboard-kiosk" "$H/bin/dashboard-kiosk" && ok "launcher installed" || bad "launcher"
cmp -s "$SRC/home/jim/.config/autostart/dashboard-kiosk.desktop" "$H/.config/autostart/dashboard-kiosk.desktop" && ok "autostart entry installed" || bad "autostart"
cmp -s "$SRC/home/jim/kiosk/user.js" "$FFDIR/$PROF/user.js" && ok "user.js in profile $PROF" || bad "user.js"
command -v desktop-file-validate >/dev/null && { desktop-file-validate "$H/.config/autostart/dashboard-kiosk.desktop" && ok "desktop file valid" || bad "desktop file invalid"; }

# --- activate: only if the login greeter is what's on screen ---
sess=$(loginctl show-seat seat0 -p ActiveSession --value 2>/dev/null)
suser=$( [[ -n $sess ]] && loginctl show-session "$sess" -p Name --value 2>/dev/null)
if [[ $fail -eq 0 && ( -z $suser || $suser == gdm ) ]] && ! pgrep -u jim -x firefox-bin >/dev/null; then
  echo "login greeter on screen -> restarting gdm3 to auto-login jim"
  systemctl restart gdm3
  for _ in $(seq 60); do pgrep -u jim -f 'firefox-bin.*--kiosk' >/dev/null && break; sleep 2; done
  pgrep -u jim -f 'firefox-bin.*--kiosk' >/dev/null && ok "kiosk Firefox running ($(pgrep -u jim -fc 'firefox-bin.*--kiosk') proc)" || bad "kiosk Firefox did not start within 120 s"
  sess=$(loginctl show-seat seat0 -p ActiveSession --value); suser=$(loginctl show-session "$sess" -p Name --value)
  [[ $suser == jim ]] && ok "seat0 session is jim (auto-login)" || bad "seat0 session user is '$suser'"
  lt=0
  for _ in $(seq 20); do                # newest Firefox GET / in the access log, as epoch
    last=$(grep -E '^127\.0\.0\.1 .*"GET / HTTP.*Firefox' /var/log/apache2/access.log | tail -1)
    lt=$(date -d "$(sed -E 's/.*\[([^]]+)\].*/\1/; s/:/ /; s#/# #g' <<<"$last")" +%s 2>/dev/null || echo 0)
    (( lt >= T0 )) && break; sleep 3
  done
  (( lt >= T0 )) && ok "dashboard page fetched by Firefox after the restart" || bad "no Firefox GET / in the access log since the restart"
else
  echo "note: '$suser' is logged in on seat0 (or a check failed); not restarting gdm3. Takes effect at the next boot."
fi
echo "RESULT: $([[ $fail -eq 0 ]] && echo PASS || echo FAIL)   (rollback: sudo bash $SRC/deploy/rollback-kiosk.sh $BK)"
exit $fail
