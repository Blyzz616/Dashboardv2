# NOTES

## Current state (2026-12-13)
- Live site: Apache + PHP on Pop!_OS 22.04, docroot `/var/www/html`, HTTP only.
- Data flow (root crontab, every 5 min):
  - `call.sh` → OpenWeatherMap One Call 3.0 → `json/`, `current/`, `48h/`, `daily/`; gnuplot `graphs/graph.plot` → `img/forecast.svg`; posts current conditions to Graylog (GELF HTTP).
  - `yr.sh` → yr.no meteogram → restyled with xmlstarlet/sed → `img/yr.svg` (front end prefers yr.svg, falls back to forecast.svg).
    Note: it sleeps 270 s then deletes `yr.svg`, so the fallback is shown for the last ~30 s of each cycle.
- Front end: `index.php` + `js/main.js` + `css/main.css`. The lemon-moisture tile (ESP32-C6 via `php/moisture.php`)
  was removed on 2026-12-13 (branch `remove-moisture`). `php/config.local.php` is now an empty template, read by nothing.
- **Database decommissioned:** the remote MariaDB host (db `home`: tables `weather`, `citrine`) is gone
  permanently. `db_write.sh` and `php/database.php` were removed and the cron line dropped
  (branch `remove-dead-db`). **Weather history writes stopped 2026-12-13.** No DB is used any more.
  (The dashboard's own local MariaDB, bound to 127.0.0.1, was never used by this project.)
- **System timezone:** custom zone `America/Vancouver_PCT`, a fixed UTC-7 offset with abbreviation `PCT`
  (applied 2026-12-13, file at `/usr/share/zoneinfo/America/Vancouver_PCT`). All `date`, cron, PHP and log
  timestamps on the box use it, and there are no DST shifts.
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
- ~~Deploy prerequisite~~ (done 2026-12-13 10:20 via `deploy/deploy-sync-live.sh`): create `config.local.sh` and `php/config.local.php` on the server before deploying this
  branch. The scripts exit if their config is missing.
- Rotate the OWM API key (precaution). **In progress:** new key created, waiting for OWM activation; then run
  `deploy/rotate-owm-key.sh` (branch `owm-key-rotation`). DB credentials are moot now that the DB host is gone.
- ~~HTTPS~~ **done 2026-12-13** (cert issuer Let's Encrypt YR1, expires 2027-03-13; certbot.timer renews,
  `certbot renew --dry-run` passed). Setup: branch `https`, `deploy/https-setup.sh`: Let's Encrypt via Cloudflare DNS-01, certbot + certbot.timer,
  token in `/root/.secrets/certbot/cloudflare.ini` (root 600). `http://dashboard.blyzz.com` redirects to https;
  `http://127.0.0.1/` and `http://localhost/` stay HTTP for the kiosk Firefox. The name has no public DNS record
  (LAN DNS only), so the site is not exposed to the internet.
- ~~Screenshot capture service~~ done: `~/bin/shot` (see CLAUDE.md).
- call.sh: validate the API reply (HTTP 200 + `.current`) before replacing data (queued as work item 2).
- Deploy script (repo → server with backup and config check) so live is never hand-edited.
- Decide fate of `drum.html`.
- Stale `/var/log/db_write.log` (about 3 MB) on the server can be archived or deleted.
- README still describes editing creds in-script. Update it to point at `config.example.*`.
- Improvement ideas: cache-bust the 5-min JSON fetches consistently; replace the yr.sh sleep/delete dance with
  an atomic swap.
