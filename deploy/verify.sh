#!/bin/bash
# Post-deploy verification. Run ON the dashboard: sudo bash verify.sh
set -u; WEB=/var/www/html; BIN=/usr/local/bin/dashboard; fail=0
ELOG=/var/log/apache2/error.log; START=$(wc -l < $ELOG)
before=$(stat -c %Y $WEB/json/full.json)
sleep 2
bash $BIN/call.sh     && echo "call.sh rc=0"     || { echo "call.sh FAILED"; fail=1; }
timeout 20 bash $BIN/yr.sh; rc=$?; [[ $rc -eq 0 || $rc -eq 124 ]] && echo "yr.sh ok (rc=$rc; script sleeps 270s, timeout expected)" || { echo "yr.sh FAILED rc=$rc"; fail=1; }
[[ -s $WEB/img/yr.svg ]] && echo "yr.svg present" || { echo "yr.svg missing"; fail=1; }
after=$(stat -c %Y $WEB/json/full.json)
[[ $after -gt $before ]] && echo "json/ updated ($(date -d @$after))" || { echo "json/ NOT updated"; fail=1; }
jq -e .current $WEB/json/full.json >/dev/null && echo "full.json valid" || fail=1
for u in / /index.php; do
  code=$(curl -s -o /tmp/v.out -w '%{http_code}' "http://127.0.0.1$u")
  echo "$code $u  $(head -c 120 /tmp/v.out | tr '\n' ' ')"
  [[ $code == 200 ]] || fail=1
done
c=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1/php/config.local.php)
[[ $c == 403 ]] && echo "config.local.php over HTTP -> 403 (dashboard-private.conf)" || { echo "config.local.php over HTTP -> $c (expected 403)"; fail=1; }
echo "--- new Apache errors:"
# ignore AH01630 "client denied" lines for the path probed on purpose above (expected 403)
PROBED='AH01630: client denied by server configuration: /var/www/html/php/config\.local\.php'
tail -n +$((START+1)) $ELOG | grep -vE "$PROBED" | grep -iE 'php (fatal|parse|warning|notice)|error' | grep -v 'wind_direction' || echo "none (excluding pre-existing \$wind_direction warning)"
tail -n +$((START+1)) $ELOG | grep -vE "$PROBED" | grep -qiE 'php (fatal|parse)|config.local' && fail=1
echo "RESULT: $([[ $fail -eq 0 ]] && echo PASS || echo FAIL)"
