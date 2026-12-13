# NOTES

## Current state (2026-12-13)
- Live site: Apache + PHP on Pop!_OS 22.04, docroot `/var/www/html`, HTTP only.
- Data flow (root crontab, every 5 min):
  - `call.sh` → OpenWeatherMap One Call 3.0 → `json/`, `current/`, `48h/`, `daily/`; gnuplot `graphs/graph.plot` → `img/forecast.svg`; posts current conditions to Graylog (GELF HTTP).
  - `yr.sh` → yr.no meteogram → restyled with xmlstarlet/sed → `img/yr.svg` (front end prefers yr.svg, falls back to forecast.svg).
    Note: it sleeps 270 s then deletes `yr.svg`, so the fallback is shown for the last ~30 s of each cycle.
  - `db_write.sh` → inserts current conditions into MariaDB (remote host), db `home`, table `weather`.
- Front end: `index.php` + `js/main.js` + `css/main.css`. Moisture tile now polls `php/moisture.php`
  (ESP32-C6 over HTTP). `php/database.php` (MariaDB table `citrine`) is no longer called by the front end.
- Secrets are loaded from `usr/local/bin/dashboard/config.local.sh` and `var/www/html/php/config.local.php`
  (gitignored; templates committed as `config.example.*`).

## What the sync-live task found
- Dashboardv2 was the closer repo (Blyzz616/dashboard is the deprecated predecessor). Live had drifted:
  `moisture.php` (new), yr.svg as the primary forecast, Graylog push in `call.sh`, `db_write.sh` rewritten for remote
  MariaDB/table `weather`, a stroke tweak in `yr.sh`, and small CSS/JS changes.
- Live had credentials hard-coded in `call.sh`, `db_write.sh`, `php/database.php`. Moved them to config.local files.
- Runtime output had been committed. It is now gitignored (`.gitkeep` keeps the dirs).
- Server cruft left out of the repo: `*_orig`, `*.w*` backups, stock Apache `index.html`.
- History (not rewritten) contains: an old DB username/password (`db_write.sh`, 2024-09-14) and
  4-decimal lat/lon in committed `json/full.json`. Treat both as burned.

## Open items
- **Deploy prerequisite:** create `config.local.sh` and `php/config.local.php` on the server before deploying this
  branch. The scripts exit if their config is missing.
- Rotate: the OWM API key and the DB password that were on live (as a precaution), plus confirm the old DB user from history is gone.
- HTTPS via Cloudflare DNS-01 (certbot/acme.sh + Cloudflare API token, stored outside the repo).
- Screenshot capture service for before/after shots of the real display.
- Deploy script (repo → server with backup and config check) so live is never hand-edited.
- Decide fate of `php/database.php` / `citrine` table (unused?) and `drum.html`.
- `db_write.sh` builds SQL by string interpolation. Validate numbers or use parameters.
- README still describes editing creds in-script. Update it to point at `config.example.*`.
- Improvement ideas: cache-bust the 5-min JSON fetches consistently; replace the yr.sh sleep/delete dance with
  an atomic swap; log rotation for `/var/log/db_write.log`.
