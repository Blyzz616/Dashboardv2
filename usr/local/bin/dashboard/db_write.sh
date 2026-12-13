#!/bin/bash

# Database credentials: DB_HOST, DB_USER, DB_PASS, DB_NAME
# Secrets/site settings live in config.local.sh (NOT committed; see config.example.sh)
CONFIG="${DASHBOARD_CONFIG:-/usr/local/bin/dashboard/config.local.sh}"
[[ -r "$CONFIG" ]] || { echo "missing $CONFIG" >&2; exit 1; }
# shellcheck source=config.example.sh
source "$CONFIG"

# JSON file path
JSON_FILE="/var/www/html/json/currently.json"

# Extract values from JSON file
DT=$(jq -r '.dt' "$JSON_FILE")
SUNRISE=$(jq -r '.sunrise' "$JSON_FILE")
SUNSET=$(jq -r '.sunset' "$JSON_FILE")
TEMP=$(jq -r '.temp' "$JSON_FILE")
PRESSURE=$(jq -r '.pressure' "$JSON_FILE")
HUMIDITY=$(jq -r '.humidity' "$JSON_FILE")
DEW_POINT=$(jq -r '.dew_point' "$JSON_FILE")
UVI=$(jq -r '.uvi' "$JSON_FILE")
CLOUDS=$(jq -r '.clouds' "$JSON_FILE")
WIND_SPEED=$(jq -r '.wind_speed' "$JSON_FILE")
WIND_DEG=$(jq -r '.wind_deg' "$JSON_FILE")

RAIN=$(cat /var/www/html/current/rain.txt 2>/dev/null || echo 0)
SNOW=$(cat /var/www/html/current/snow.txt 2>/dev/null || echo 0)

#mysql -h "$DB_HOST" -u "$DB_USER" -p"$DB_PASS" "$DB_NAME" <<EOF


# Insert data into MariaDB
mariadb -u "$DB_USER" -h "$DB_HOST" -p"$DB_PASS" -D "$DB_NAME"<<EOF
INSERT INTO weather
(
  timestamp,
  dt,
  temp,
  qnh,
  humidity,
  dew,
  uvi,
  clouds,
  wind_spd,
  wind_deg,
  rain,
  snow
)
VALUES
(
  NOW(),
  '$DT',
  '$TEMP',
  '$PRESSURE',
  '$HUMIDITY',
  '$DEW_POINT',
  '$UVI',
  '$CLOUDS',
  '$WIND_SPEED',
  '$WIND_DEG',
  '$RAIN',
  '$SNOW'
);
EOF

date >> /var/log/db_write.log
