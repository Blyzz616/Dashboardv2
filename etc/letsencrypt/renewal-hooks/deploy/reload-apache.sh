#!/bin/sh
# certbot deploy hook: runs after a successful renewal. Picks up the new cert.
apache2ctl configtest && systemctl reload apache2
