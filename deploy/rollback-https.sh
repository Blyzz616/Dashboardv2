#!/bin/bash
# Undo https-setup.sh's Apache + shot changes. sudo bash rollback-https.sh /home/jim/backups/https-<TS>
# Leaves the certificate, certbot, its timer and the Cloudflare credentials in place (harmless);
# remove them by hand if wanted: certbot delete --cert-name dashboard.blyzz.com; rm -r /root/.secrets/certbot
set -euo pipefail
BK=${1:?backup dir}
[[ $EUID -eq 0 ]] || { echo "run with sudo"; exit 1; }
[[ -f $BK/etc-apache2.tar.gz && -f $BK/shot ]] || { echo "missing backup files in $BK"; exit 1; }
a2dissite -q dashboard-ssl 2>/dev/null || true
tmp=$(mktemp -d); tar -xzf "$BK/etc-apache2.tar.gz" -C "$tmp"
install -o root -g root -m 644 "$tmp/etc/apache2/sites-available/000-default.conf" /etc/apache2/sites-available/000-default.conf
# restore module state as it was
[[ -e $tmp/etc/apache2/mods-enabled/ssl.load ]]     || a2dismod -q -f ssl >/dev/null 2>&1 || true
[[ -e $tmp/etc/apache2/mods-enabled/rewrite.load ]] || a2dismod -q -f rewrite >/dev/null 2>&1 || true
rm -rf "$tmp"
install -o jim -g jim -m 755 "$BK/shot" /home/jim/bin/shot
apache2ctl configtest && systemctl restart apache2
c=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1/); echo "http://127.0.0.1/ -> $c"
echo "rolled back from $BK"
