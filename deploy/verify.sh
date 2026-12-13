#!/bin/bash
# Post-deploy verification. Run ON the dashboard: sudo bash verify.sh
set -u; WEB=/var/www/html; BIN=/usr/local/bin/dashboard; fail=0
ELOG=/var/log/apache2/error.log; START=$(wc -l < $ELOG)
before=$(stat -c %Y $WEB/json/full.json)
sleep 2
bash $BIN/call.sh     && echo "call.sh rc=0"     || { echo "call.sh FAILED"; fail=1; }
timeout 20 bash $BIN/yr.sh; rc=$?; [[ $rc -eq 0 || $rc -eq 124 ]] && echo "yr.sh ok (rc=$rc; script sleeps 270s, timeout expected)" || { echo "yr.sh FAILED rc=$rc"; fail=1; }
[[ -s $WEB/img/yr.svg ]] && echo "yr.svg present" || { echo "yr.svg missing"; fail=1; }
bash $BIN/db_write.sh && echo "db_write.sh rc=0" || { echo "db_write.sh FAILED"; fail=1; }
after=$(stat -c %Y $WEB/json/full.json)
[[ $after -gt $before ]] && echo "json/ updated ($(date -d @$after))" || { echo "json/ NOT updated"; fail=1; }
jq -e .current $WEB/json/full.json >/dev/null && echo "full.json valid" || fail=1
for u in / /index.php /php/database.php /php/moisture.php /php/config.local.php; do
  code=$(curl -s -o /tmp/v.out -w '%{http_code}' "http://127.0.0.1$u")
  echo "$code $u  $(head -c 120 /tmp/v.out | tr '\n' ' ')"
  [[ $code == 200 ]] || fail=1
done
[[ ! -s /tmp/v.out ]] && echo "config.local.php serves empty body (good)" || { echo "config.local.php leaks output!"; fail=1; }
echo "--- new Apache errors:"
tail -n +$((START+1)) $ELOG | grep -iE 'php (fatal|parse|warning|notice)|error' | grep -v 'wind_direction' || echo "none (excluding pre-existing \$wind_direction warning)"
tail -n +$((START+1)) $ELOG | grep -qiE 'php (fatal|parse)|config.local' && fail=1
echo "RESULT: $([[ $fail -eq 0 ]] && echo PASS || echo FAIL)"
