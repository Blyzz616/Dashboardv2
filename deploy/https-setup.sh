#!/bin/bash
# HTTPS for dashboard.blyzz.com: Let's Encrypt via Cloudflare DNS-01, Apache SSL vhost,
# HTTP->HTTPS redirect for the public name only (127.0.0.1/localhost stay HTTP for the kiosk Firefox).
#
# Run ON the dashboard as jim (token read from stdin, never argv/echo; only needed the first time):
#   read -rsp 'Cloudflare API token: ' T; echo; printf '%s\n' "$T" | sudo bash ~/dashboard-deploy/Dashboardv2/deploy/https-setup.sh; unset T
# Rollback: sudo bash ~/dashboard-deploy/Dashboardv2/deploy/rollback-https.sh /home/jim/backups/https-<TS>
set -uo pipefail
SRC=$(cd "$(dirname "$0")/.." && pwd)
FQDN=dashboard.blyzz.com
CRED_DIR=/root/.secrets/certbot; CRED=$CRED_DIR/cloudflare.ini
TS=$(date +%Y%m%d-%H%M%S); BK=/home/jim/backups/https-$TS
die() { echo "FAIL: $*"; echo "RESULT: FAIL   (rollback: sudo bash $SRC/deploy/rollback-https.sh $BK)"; exit 1; }
ok()  { echo "ok   $*"; }
[[ $EUID -eq 0 ]] || { echo "run with sudo"; exit 1; }

# ---- 0. Backup (before any change) ----
install -d -m 700 "$BK"
tar -czf "$BK/etc-apache2.tar.gz" -C / etc/apache2 || die "backup /etc/apache2"
tar -czf "$BK/html-$TS.tar.gz" -C / var/www/html usr/local/bin/dashboard || die "backup html"
cp -a /home/jim/bin/shot "$BK/shot"
for t in "$BK"/*.tar.gz; do tar -tzf "$t" >/dev/null || die "backup $t does not list"; done
ok "backup: $BK"

# ---- 1. Cloudflare credentials (root:root 600, outside the repo) ----
if [[ ! -s $CRED ]]; then
  [[ -t 0 ]] && die "no $CRED yet: pipe the Cloudflare API token on stdin (see usage)"
  IFS= read -r TOKEN || true; TOKEN=${TOKEN//[[:space:]]/}
  [[ ${#TOKEN} -ge 30 && $TOKEN =~ ^[A-Za-z0-9_-]+$ ]] || die "token looks wrong (empty/short/bad chars); nothing written"
  install -d -o root -g root -m 700 "$CRED_DIR"
  ( umask 077; printf 'dns_cloudflare_api_token = %s\n' "$TOKEN" > "$CRED" )
  unset TOKEN
fi
chown root:root "$CRED"; chmod 600 "$CRED"
[[ $(stat -c '%U:%G %a' "$CRED") == "root:root 600" ]] && ok "credentials $CRED root:root 600" || die "cred perms"

# ---- 2. Packages ----
DEBIAN_FRONTEND=noninteractive apt-get install -y -q certbot python3-certbot-dns-cloudflare >/dev/null || die "apt install"
ok "certbot $(certbot --version 2>&1 | awk '{print $2}') + dns-cloudflare installed"

# ---- 3. Certificate (staging dry-run first, then real) ----
CB=(certbot certonly --non-interactive --agree-tos --register-unsafely-without-email
    --dns-cloudflare --dns-cloudflare-credentials "$CRED" --dns-cloudflare-propagation-seconds 30
    --keep-until-expiring -d "$FQDN")
"${CB[@]}" --dry-run >"$BK/certbot-dryrun.log" 2>&1 || { tail -15 "$BK/certbot-dryrun.log"; die "certbot dry-run (staging) failed; no cert requested"; }
ok "staging dry-run passed"
"${CB[@]}" >"$BK/certbot.log" 2>&1 || { tail -15 "$BK/certbot.log"; die "certbot issuance failed"; }
LIVE=/etc/letsencrypt/live/$FQDN
[[ -s $LIVE/fullchain.pem && -s $LIVE/privkey.pem ]] || die "cert files missing"
ok "cert: $(openssl x509 -in $LIVE/fullchain.pem -noout -subject -enddate | tr '\n' ' ')"

# ---- 4. Renewal hook ----
install -o root -g root -m 755 "$SRC/etc/letsencrypt/renewal-hooks/deploy/reload-apache.sh" /etc/letsencrypt/renewal-hooks/deploy/reload-apache.sh
systemctl is-enabled certbot.timer >/dev/null 2>&1 && ok "certbot.timer enabled" || die "certbot.timer not enabled"

# ---- 5. Apache ----
install -o root -g root -m 644 "$SRC/etc/apache2/sites-available/000-default.conf"  /etc/apache2/sites-available/000-default.conf
install -o root -g root -m 644 "$SRC/etc/apache2/sites-available/dashboard-ssl.conf" /etc/apache2/sites-available/dashboard-ssl.conf
a2enmod -q ssl rewrite >/dev/null && a2ensite -q dashboard-ssl >/dev/null || die "a2enmod/a2ensite"
apache2ctl configtest 2>&1 | grep -q 'Syntax OK' || { apache2ctl configtest; die "apache configtest"; }
systemctl restart apache2 || die "apache restart"   # restart (not reload) to open :443 after enabling mod_ssl
sleep 1; ok "apache: ssl+rewrite enabled, dashboard-ssl site on"

# ---- 6. shot -> https URLs ----
install -o jim -g jim -m 755 "$SRC/home/jim/bin/shot" /home/jim/bin/shot
grep -q 'https://dashboard.blyzz.com/shots' /home/jim/bin/shot && ok "~/bin/shot uses https URL base" || die "shot not updated"

# ---- 7. Verify ----
fail=0; chk() { if eval "$2"; then ok "$1"; else echo "FAIL $1"; fail=1; fi; }
R=(--resolve "$FQDN:443:127.0.0.1" --resolve "$FQDN:80:127.0.0.1")
chk "https://$FQDN/ -> 200, cert verifies"      '[[ $(curl -s "${R[@]}" -o /dev/null -w "%{http_code}" https://$FQDN/) == 200 ]]'
chk "http://$FQDN/x?y -> 301 https://$FQDN/x?y" '[[ $(curl -s "${R[@]}" -o /dev/null -w "%{http_code} %{redirect_url}" "http://$FQDN/x?y") == "301 https://$FQDN/x?y" ]]'
chk "http://127.0.0.1/ -> 200 (kiosk, no redirect)" '[[ $(curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1/) == 200 ]]'
chk "http://localhost/ -> 200 (no redirect)"    '[[ $(curl -s -o /dev/null -w "%{http_code}" http://localhost/) == 200 ]]'
chk "https shots/latest.png -> 200"            '[[ $(curl -s "${R[@]}" -o /dev/null -w "%{http_code}" https://$FQDN/shots/latest.png) == 200 ]]'
chk "https shots/.lock -> 403"                 '[[ $(curl -s "${R[@]}" -o /dev/null -w "%{http_code}" https://$FQDN/shots/.lock) == 403 ]]'
chk "TLS <=1.1 not negotiated"                       '! curl -s "${R[@]}" --tls-max 1.1 -o /dev/null https://$FQDN/ 2>/dev/null'
chk "certbot renew --dry-run"                  'certbot renew --dry-run >"$BK/renew-dryrun.log" 2>&1'
chk "no new PHP/SSL errors in apache log"      '! tail -n 50 /var/log/apache2/error.log | grep -E "$(date "+%a %b %d %H:")" | grep -qiE "ssl:(error|emerg)|AH0.*(fatal|emerg)"'
echo "RESULT: $([[ $fail -eq 0 ]] && echo PASS || echo FAIL)   (rollback: sudo bash $SRC/deploy/rollback-https.sh $BK)"
exit $fail
