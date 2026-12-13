# Copy to config.local.sh on the server (same directory) and fill in.
# config.local.sh is gitignored. Recommended: chown root:root; chmod 600.
# Sourced by call.sh, db_write.sh, yr.sh.

# OpenWeatherMap One Call 3.0
LAT=""          # e.g. "49.00"
LON=""          # e.g. "-122.00"
APP_ID=""       # OWM API key

# MariaDB (db_write.sh -> table `weather`)
DB_HOST=""
DB_USER=""
DB_PASS=""
DB_NAME=""

# Graylog GELF HTTP input (call.sh GRAYLOG_WEATHER)
GRAYLOG_GELF_URL=""   # e.g. "http://graylog.example.lan:12202/gelf"

# yr.no location id for the meteogram (yr.sh), e.g. "2-1234567"
YR_LOCATION=""
