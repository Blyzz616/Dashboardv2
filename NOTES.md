# NOTES

## Current state (2026-12-26 18:00) — start here
**Live == `main`** for every file a deploy touched (each deploy script verifies live == its pinned TARGET; last:
`forecast-refresh` 339abec, merged into main). The owner's work queue is empty: every item handed over is done,
deployed (owner PASS) and merged. No branch is pending; new work starts from `main`.

Done 2026-12-20..26 (sections below have details): current-conditions refresh, kiosk watchdog
(`dashboard-watchdog` + heartbeat), snow 2x, clock rain/snow (caps, slough, beads, melt), flare fixes (rain band at
fractional dpr, throttle, kiosk-only layout/heartbeat posts), bead/snow slopes, forecast refresh (7-day + alerts every
5 min, description from `.current`).

Quick health check for a new session:
- `ssh dashboard 'cat /var/lib/dashboard/heartbeat.json'` → fresh `time` (posted every minute by the kiosk page),
  `"flare":{"fps":24,"throttled":0,"off":false}`.
- `~/bin/shot check` and look at it (night shade 22:00–06:00 makes it black; shot refuses blank captures).
- Drift check: compare `md5sum` of live files with `git show main:<path> | md5sum`.

Test leftovers on the server (jim, harmless): `~/wr-test` (proxy.py, `ov/inject.html` = shade/alert hide only;
not running), `~/flare-test/` (bundle drop dir). The deploy copy `~/dashboard-deploy/Dashboardv2` has branch
`forecast-refresh` checked out; that is fine (installs are pinned).

Box and access
- Pop!_OS 22.04, GNOME 42 on **X11**, Apache 2.4 + PHP 8.1, docroot `/var/www/html`. Screen HDMI-1 1360x768.
- Reach it as `ssh dashboard` (jim@dashboard.blyzz.com). jim has **no passwordless sudo**: anything root is a deploy
  script the owner runs (`sudo bash ~/dashboard-deploy/Dashboardv2/deploy/<x>.sh`). Never install packages yourself;
  give the owner the apt command.
- `https://dashboard.blyzz.com` (LAN DNS only, Let's Encrypt via Cloudflare DNS-01); the kiosk itself uses `http://127.0.0.1/`.
- Kiosk: GDM auto-login jim on display `:0`, `~/bin/dashboard-kiosk` (autostart) runs Firefox `--kiosk` and
  `unclutter-xfixes --timeout 1` (journal tag `dashboard-kiosk`). Escape hatch: `touch ~/.config/dashboard-kiosk.off`.
- **Night shade 22:00–06:00** (`main.js updateNightShade`): the screen is ~black, `shot` refuses blank captures, flare
  doesn't animate. Take before/after shots in daytime.

How work is done (see CLAUDE.md rules 1–6)
- One item at a time: branch off the previous item's branch → `~/bin/shot <item>-before` → change, commit (secret grep),
  push → **pinned-commit deploy script** `deploy/<item>.sh` (+ `rollback-<item>.sh`): `git show BASE/TARGET:path` into a temp
  dir, drift check live == BASE, backup to `~/backups/<item>-<TS>`, install, verify, `RESULT: PASS/FAIL` → owner runs it
  with sudo → hard reload the kiosk (`eval "$(~/bin/shot --env)"; xdotool search --name "Dashboard — Mozilla Firefox"
  windowactivate --sync key ctrl+shift+r`), confirm the new `?v=` asset in the Apache access log, wait ~10 s →
  `shot <item>-after` → report both URLs → merge into `main` (`--no-ff`), push.
- Deploy copy on the server: `~/dashboard-deploy/Dashboardv2` (owned by jim; `git fetch` + checkout the item branch there).
  Its checked-out branch doesn't matter for installs (pinned commits). Dry-run a script's pre-checks as jim by stripping
  the EUID check and `runuser`, cutting it at the backup step, and running the copy **inside** `deploy/` (SRC = dirname/..).
- Look/feel choices: mock them on the real display in a **test tab**: a tiny Python proxy on 127.0.0.1:87xx serves the live
  page with the variant swapped in and swallows POSTs (keeps the 2b log clean), `firefox --new-tab` it, `shot`, close with
  ctrl+w on the tab's window title. Hide the night shade in the tab with injected CSS if needed. (The old proxies in
  `~/flare-test` were deleted 2026-12-15; recreate as needed.)
- Shell checks in deploy scripts: under `pipefail` don't `curl | grep -q` bodies > 64 KB (false FAIL, see Item 13).

Front end at a glance
- Top row: date + holiday markers, temperature/description/wind vane, meteogram (`img/yr.svg`, item 13 format). Clock row.
  Bottom row: sun dial, 7-day forecast with dates, moon (position/phase/chevron, `js/moon.js`).
- Test tab recipe (2026-12-26): `~/wr-test/proxy.py PORT` (127.0.0.1) serves files from `~/wr-test/ov/` by path
  (query ignored; e.g. `ov/js/main.js`, `ov/daily/plus1.json`, `ov/current/alerts.txt` replace the live ones), swallows
  POSTs into `post.log` (use them as a reporter from injected JS), retitles the page "DashTest" and injects
  `ov/inject.html`. Open: `eval "$(~/bin/shot --env)"; firefox --new-tab http://127.0.0.1:8766/?...`; close:
  `xdotool search --name DashTest windowactivate --sync key ctrl+w`; stop: `kill $(cat pid)`. If inject polls
  `/variant` to switch URLs, `ov/variant` must exist (else it navigates to a 404). Back up `ov` before, restore after.
  Clock offset for tests: in the test copy of main.js, `updateClock` uses `new Date(Date.now() + (window.__clockOffset||0))`.
- Weather flare behind all content (`js/flare.js`, `php/flare.php`; off switch `php/flare.local.json {"enabled":false}` or
  `?flare=off`; test mode `?flare=test&effect=rain|snow|leaves|frost&intensity=0..1&temp=-3`): frost image by temperature,
  rain 3x (`RAIN` constant), snow 2x (`SNOW` constant, branch `snow-visibility`), leaves.
  Snow level = OWM `snow.1h` mm/h / 4.33, floor 0.2 mm/h (icon/description alone = 0.2 -> 52 flakes), 300 flakes at >= 4.33 mm/h
  (flakes = 40 + 260 x level). OWM publishes no mm/h limits for "light snow"/"snow"/"heavy snow"; the flake count follows
  `snow.1h` only, not the description. Leaves are still at the original subtle level; the owner is judging them live
  in wind alerts.
- Monitors: 2b meteogram layout log `/var/lib/dashboard/layout.jsonl` (baseline in "Item 13" below);
  `tools/moon_check.py` (moon vs DE421), `tools/cursor_check.py` (X cursor image).

Data and backend
- Data flow (root crontab, every 5 min):
  - `call.sh` → OpenWeatherMap One Call 3.0 → `json/`, `current/`, `48h/`, `daily/`; gnuplot `graphs/graph.plot` → `img/forecast.svg`; posts current conditions to Graylog (GELF HTTP).
  - `yr.sh` → yr.no meteogram → validated → restyled with xmlstarlet/sed (wind panel dropped, plot stretched 1.6x,
    viewBox; item 13) → validated → atomic `mv` to `img/yr.svg`.
    On any failure the last good `yr.svg` stays (logged as `dashboard-yr` in the journal). The old `sleep 270; rm yr.svg`
    is gone (branch `meteogram`). Before that, a page load in the last ~30 s of each 5-min cycle got a 404 and showed no
    meteogram at all (seen 2026-12-13 17:39:52).
  - `call.sh` fetch is validated (HTTP 200 + `.current/.hourly/.daily`) and replaced atomically. On failure the last good
    data stays and nothing derived is rewritten (logged as `dashboard-call`). The API key goes to curl on stdin, not argv.
  - Front end: `index.php` picks yr.svg or forecast.svg server-side; JS falls back only when yr.svg is missing (404).
  - Meteogram layout monitor (2b): `main.js` measures the forecast `<object>` vs container/top row/clock/viewport after
    every load (+3 s), every 5 min and on resize, and POSTs it to `php/layout-log.php` (loopback only), which writes
    `/var/lib/dashboard/layout.jsonl` (rotates at 2 MB) and `layout-latest.json`. `~/bin/shot` attaches the latest record
    to each shot in `index.json` (`layout`, `layout_age_s`).
- Front end: `index.php` + `js/main.js` + `css/main.css`. The lemon-moisture tile (ESP32-C6 via `php/moisture.php`)
  was removed on 2026-12-13 (branch `remove-moisture`). `php/config.local.php` is now an empty template, read by nothing.
- **Database decommissioned:** the remote MariaDB host (db `home`: tables `weather`, `citrine`) is gone
  permanently. `db_write.sh` and `php/database.php` were removed and the cron line dropped
  (branch `remove-dead-db`). **Weather history writes stopped 2026-12-13.** No DB is used any more.
  (The dashboard's own local MariaDB, bound to 127.0.0.1, was never used by this project.)
- **System timezone:** custom zone `America/Vancouver_PCT`, a fixed UTC-7 offset with abbreviation `PCT`
  (applied 2026-12-13, file at `/usr/share/zoneinfo/America/Vancouver_PCT`). All `date`, cron, PHP and log
  timestamps on the box use it, and there are no DST shifts.
- **Moon (work item 3, branch `moon-position`):** position and phase are computed in the browser by `js/moon.js`
  (Meeus main lunar terms + topocentric parallax + refraction; SunCalc 1.9.0 vendored in `js/vendor/`, BSD-2-Clause,
  for illumination and as the coarse fallback). Location comes from `json/full.json`. Arc: east = left, height linear in
  altitude, with this pass's maximum altitude at the top (below the horizon: depth linear, pass minimum at the bottom).
  OWM moonrise/moonset (`current/moonup.txt`, `moondn.txt`) are only used if the model fails. The phase image is chosen by
  measured lit area (`img/moon/lit.json`, made by `tools/moon_images.py`) to match the true illumination.
  Check: `tools/moon_check.py --full-json <copy of full.json> --gjs-ssh dashboard` (30 days vs DE421; asserts
  drawn-above iff alt>0 outside +-3 min of a crossing, image within 5 pts, correct side). 2026-12-13 result: alt
  median 0.17 deg, rise/set max 3.0 min, image max 4.4 pts. All pass.
  Waxing/waning chevron (work item 7): a faint "<" on the phase image's equator, 0.06 R east (left) of the drawn
  terminator. The terminator always moves east; seen from the northern hemisphere that is left in these north-up images, in
  both phases. Waxing: pale, on the dark side. Waning: dark, on the lit side. Hidden within +-12 h of full/new, and whenever
  the chosen image has no terminator: the image set jumps 0 -> 7.3 % and 90.9 -> 98.5 %, so in practice about +-1.5 days
  around full and new (visible ~73 % of a lunation). New intermediate images would close that gap.
  `tools/moon_check.py` asserts direction, side per the image's own pixels vs skyfield, inside-disk and hiding: all pass.
  Before this: the old arc logic drew the moon below the horizon whenever moonset preceded moonrise on the same day
  (about a third of the time). The images were picked by phase, but their lit area is ~linear in phase (up to 20 pts off).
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
- ~~REMINDER 2026-12-14 ~18:00 PCT: collect the 24 h meteogram overflow report~~ **done 2026-12-14** (840 records, no content
  overflow at 1360x768; the overlaps_clock flags were all from shortened non-fullscreen viewports). Original note (work item 2b) from
  `/var/lib/dashboard/layout.jsonl`. Exclude `reason=selftest` (deploy-script test records). Use `content` /
  `content_overflow` (the drawn meteogram; live since 2026-12-13 17:59). The `overflow` box flags are always true: the
  `<object>` is the SVG's intrinsic 782x391 and its lower 139 px is transparent padding over the clock row.
  **Superseded by the item 13 baseline below (2026-12-15 09:57).** Old baseline (17:59): content 764x265 at y=26..291. That is already 15 px below the top row's bottom (276), so
  `taller_than_row` is true normally, with 5 px clear of the clock row (296). Report deviations from this baseline
  (size/position changes, `overlaps_clock`, `wider_than_container`, `off_screen`) and any `content: null` records.
- ~~Deploy prerequisite~~ (done 2026-12-13 10:20 via `deploy/deploy-sync-live.sh`): create `config.local.sh` and `php/config.local.php` on the server before deploying this
  branch. The scripts exit if their config is missing.
- ~~Rotate the OWM API key~~ **done 2026-12-13** (work item 0c): new key installed with `deploy/rotate-owm-key.sh`
  (PASS), old key deleted at OWM. The key is only in `config.local.sh` (root 600). It was never committed.
- ~~HTTPS~~ **done 2026-12-13** (cert issuer Let's Encrypt YR1, expires 2027-03-13; certbot.timer renews,
  `certbot renew --dry-run` passed). Setup: branch `https`, `deploy/https-setup.sh`: Let's Encrypt via Cloudflare DNS-01, certbot + certbot.timer,
  token in `/root/.secrets/certbot/cloudflare.ini` (root 600). `http://dashboard.blyzz.com` redirects to https;
  `http://127.0.0.1/` and `http://localhost/` stay HTTP for the kiosk Firefox. The name has no public DNS record
  (LAN DNS only), so the site is not exposed to the internet.
- ~~Screenshot capture service~~ done: `~/bin/shot` (see CLAUDE.md).
- ~~`yr.svg` has no `viewBox`~~ fixed in work item 13 (branch `meteogram-plot`): see "Item 13" below.
- ~~Non-atomic writes~~ fixed 2026-12-13 (branch `atomic-writes`): every web-visible `call.sh` output (`json/`, `current/`,
  `48h/`, `daily/`, gnuplot's `img/forecast.svg`) goes through `publish()`: temp file in the same dir, then `mv`.
  Owner/mode are kept and empty output is refused. `currently.json` is fully built (jq + 2 sed edits) before it is published.
  Seen before the fix: "Error: Invalid data format in plus3.json" at ~18:40. Race test: old in-place writes gave 7/14
  invalid reads, publish() 0/97. `index.php` now renders a missing/invalid `plusN.json` as day name + date + "—".
- `call.sh` still uses about 15 fixed-name files in `/tmp` as root (gnuplot inputs, not web-visible). Move them to a private
  work dir (mktemp -d).
- ~~Deploy script (repo → server with backup and config check)~~ done: one pinned-commit script per item in `deploy/`.
- Decide fate of `drum.html`.
- Current conditions (branch `current-refresh`, 2026-12-20): `main.js updateCurrentConditions()` refreshes temperature, humidity,
  UVI, description, icon and sun times from `json/currently.json` every 5 min; wind text + vane every 5 min too (was 15).
  Before: icon/humidity/UVI were PHP-only and the temperature refresh looked up a non-existent `id="temp"`.
  ~~7-day icons/min-max PHP-only, alerts hourly, description from `.hourly[0]`~~ fixed by `forecast-refresh` (2026-12-26, below).
  Date, day names and holiday markers are PHP-only but only change at midnight (reload at 00:06).
- Wind (work item 5): speed shown in km/h (m/s x 3.6, 0 decimals), first painted by PHP. The weathervane re-reads `current/winddeg.txt` + `windspd.txt` every 5 min. Its wiggle
  period is max(0.5, 2 - speed[m/s] x 0.1) s, unchanged. Vane convention: the arrow points INTO the wind (the direction
  OWM `wind_deg` blows from, like a real weathervane); the glyph `c` in `fonts/arrows.ttf` points north at rotate(0).
  Since work item 6, `updateWindDirection()` also rewrites the km/h text from the same `windspd.txt` value (on load
  and every 5 min), so text and wiggle always agree.
- Holiday markers (work item 8): `php/holidays.php` puts a tiny muted icon after today's date and after each forecast
  day's date (max 2, name as tooltip). Public set computed in code: BC stats (incl. Good Friday from Easter, Victoria
  Day, NDTR Sept 30, Canada Day observed Jul 2 when Jul 1 is a Sunday) + Boxing Day, NYE, Halloween, Valentine's,
  St. Patrick's; no Christmas Eve. Checked 2024-2035 against an independent Python computation: 194/194 match.
  Personal set: `php/holidays.local.json` (gitignored; jim:www-data 640, edit without sudo; template
  `holidays.example.json`). Validate: `php /var/www/html/php/holidays.php --check`; list a year: `--year 2027`.
  `*.local.json` / `*.local.php` are denied over HTTP (`etc/apache2/conf-available/dashboard-private.conf`).
  Rollover: `main.js` reloads the page at 00:06 local (after the 00:00/00:05 `call.sh` runs), so the PHP-rendered
  date header, markers and forecast day names change at midnight (branch `midnight-reload`). Timezones agree: on this
  box `America/Vancouver` resolves to UTC-7, same as the system zone `America/Vancouver_PCT`. PHP's own default is
  `America/Denver` (`date.timezone` unset), but index.php sets America/Vancouver before any date output.
  Verify after the first night: the access log should show Firefox `GET /` at ~00:06.
- 7-day forecast (work item 6): date under each day name (`M j`, America/Vancouver, like the day name).
- ~~`$wind_direction` PHP warning~~ fixed (work item 4): misspelt `$wind_deg`, warned on every render, attribute unused by JS.
- Stale `/var/log/db_write.log` (about 3 MB) on the server can be archived or deleted.
- README still describes editing creds in-script. Update it to point at `config.example.*`.
- Improvement idea: cache-bust the 5-min JSON fetches consistently. (~~yr.sh sleep/delete dance~~ replaced by an atomic swap.)

## Item 9 flare: prototype measurement (2026-12-14, real display, kiosk Firefox, branch `flare`)
Method: test server on 127.0.0.1:8765 proxies the live page (+ prototype when ?flare=test), new tab per variant,
15 s settle, 45 s CPU (% of one core; firefox parent + content procs + Xorg + gnome-shell), 5 s frame stats from the page.
Baseline (no flare): total 142.4 / 140.8 (start/end), live dashboard tab 143.5 -> noise about +-4.

| variant (300 drops/flakes, 12 leaves) | total | delta | fps (target) | draw avg / max ms |
|---|---|---|---|---|
| rain 24 fps half-res | 148.5 | +6 | 23.8 (24) | 0.17 / 2 |
| rain 15 half | 142.1 | 0 | 15.0 | 0.15 / 5 |
| rain 30 half | 147.0 | +5 | 30.0 | 0.14 / 2 |
| rain 24 full-res | 142.6 | 0 | 23.8 | 0.15 / 2 |
| snow 24 half | 141.6 | 0 | 23.9 | 0.13 / 1 |
| leaves 24 half | 138.3 | -3 | 23.8 | 0.27 / 2 |
| frost (static) | 133.8 | -8 | - | - |
| all 24 half | 139.0 | -3 | 23.9 | 0.98 / 3 |
| all 24 full | 135.7 | -6 | 23.8 | 1.41 / 7 |
Frame gaps p95 = the frame interval (no late frames). Flare cost is below the measurement noise (<= ~+6).
Baseline note: the kiosk Firefox parent runs ~85 % (yesterday ~42 % in a 1360x682 non-fullscreen window);
content procs ~44 % (earlier samplers read 0 for them: /proc stat names with spaces). WebRender low-priority
workers (SVG rasterisation) dominate. Separate from item 9.

Frost v3 (2026-12-14): the procedural crystals are replaced by Jim's image `img/flare/frost.png` (source 1672x941,
box-resampled to 1360x768 with premultiplied alpha; transparent centre). Static, behind all content; only its opacity
changes: 0 above 0 C, 0.15 at 0 C .. 0.5 at -10 C, 180 s fade, changes < 0.02 ignored. Fetched only once frost is on.
Readability on shots at -3 / -10 C: sunrise time (sun dial) and the meteogram's top-right hour labels + right axis
numbers were lost at -10; the date was degraded; the moon was fine. A CSS mask (4 soft ellipses, 15-45 % frost kept)
fixes these. Shots: 20261214-113720-flare-frostimg-none, -113825-..-m3, -113931-..-m10 (unmasked),
20261214-114448-flare-frostmask-m3, -114554-flare-frostmask-m10 (masked).
CPU (total, % of one core): no flare 145.2 / 138.9 / 135.1; unmasked -3 141.2, -10 134.6; masked -3 136.7, -10 140.3
-> no measurable cost.
Data fix: currently.json (call.sh) has a top-level `icon` and `weather` = description; flare.js read `weather.icon`,
so rain/snow from the icon never fired. Now reads `icon`, and also the description (rain|drizzle|shower|thunder, snow|sleet).

## Forecast refresh (branch `forecast-refresh`, deploy/forecast-refresh.sh, 2026-12-26)
- 7-day forecast: `main.js updateSevenDay()` refreshes each day's icon + min/max from `daily/plusN.json` every 5 min
  (PHP still paints first; names/dates/holiday markers stay until the 00:06 reload). `index.php` writes `data-date` on
  each `.day-container`; a file is applied only if its `dt` is that day (guards midnight..00:06); missing/invalid file
  keeps what's shown; temperatures truncated like PHP `intval()`.
- `call.sh`: description from `.current.weather[0].description` (same source as the icon), fallback `hourly[0]`.
  Before it came from `hourly[0]`: "Moderate rain" beside a broken-clouds icon (before shot).
- Alerts: polled every 5 min (no-store). New/changed alert shows 60 s at once, an unchanged one again hourly, hides at
  once when `alerts.txt` disappears.
- Test tab data swap (timers 15 s in the test copy): swapped days applied; wrong-date, invalid-JSON and no-icon days
  kept; alert shown / replaced / hidden; no JS errors.
- Deploy (owner PASS, 339abec): call.sh run by the script, description "Broken clouds" == current.weather[0] (icon 04n);
  data-date on 7 days; kiosk fetched the new main.js 17:52:16; heartbeat fps 24, throttled 0.
  Before https://dashboard.blyzz.com/shots/20261226-172925-forecast-refresh-before.png
  after https://dashboard.blyzz.com/shots/20261226-175228-forecast-refresh-after.png
  test tab https://dashboard.blyzz.com/shots/20261226-173012-forecast-refresh-testtab-swapped.png ,
  https://dashboard.blyzz.com/shots/20261226-173034-forecast-refresh-testtab-alert.png

## Bead/snow slopes (branch `bead-slope`, deploy/bead-slope.sh, 2026-12-26)
- Owner saw a rain bead resting on the steep upper-left curve of the 6. Cause: the bead's slope came from the
  neighbouring 4-px columns searched +-2 rows; on a steep curve both were out of range, counted equal -> slope 0 ->
  braked to rest. Now slopeOf() takes the slope from the glyph's anti-aliased coverage over a 5x5-cell (20 px) window,
  for beads and snow. Beads on surfaces steeper than 37 deg always slide downhill (min 40 px/s, accelerating) and
  never rest; they rest only on flatter tops/edges. Snow surfaces barely changed (small ledges kept; two ticks on the
  8's waist now steep).
- Test: `beaddebug=1` (rings: green resting, yellow moving, red sliding on steep). Heavy rain on 0 8 3 6 / 0 9 3 0:
  55 beads seen on steep surfaces, 0 standing still between 1-s checks.
- Deploy (owner PASS, 565b63b): kiosk heartbeat after: fps 24, throttled 0. CPU not re-measured (owner: heartbeat
  is enough). Before https://dashboard.blyzz.com/shots/20261226-170452-bead-slope-before.png
  after https://dashboard.blyzz.com/shots/20261226-170940-bead-slope-after.png (no rain then), heavy-rain debug tab
  https://dashboard.blyzz.com/shots/20261226-171020-bead-slope-after-testtab-heavy-rain-debug.png

## Flare fixes (branch `flare-fixes`, deploy/flare-fixes.sh, 2026-12-26)
- Rain band along the bottom edge in desktop Chrome (Windows, dpr 1.25): the canvas buffer was sized from
  innerWidth/Height and cleared in CSS px. At dpr 1.25 the viewport is fractional (743.2 CSS px) while innerHeight
  says 743, so the clear covered 371.5 of 372 buffer rows; Chrome keeps the half-covered row, so every drop crossing
  it left a dot. Firefox clears it, so the kiosk never showed it. Fix: buffer from the canvas's own box
  (ResizeObserver + resize), exact scale, clear in buffer px; particles recycle only fully off-screen.
  Owner confirmed in Chrome after deploy: band gone. Test: `?flare=test&effect=rain&intensity=1&probe=10` (overlay +
  console: size, scale, "band": true/false from the last buffer rows).
- Melt: above 0 C caps shrink (top + ends first), full cap ~35 min, 3x in rain; at or below 0 C they stay.
  Test: `temp=3&melt=60`.
- Throttle: old code lowered fps after hide/show (stats window spanned the pause): reproduced 24->12->6. Now pauses
  (> 0.5 s gap) and unfocused windows aren't judged, two slow windows in a row needed. heartbeat.json carries
  `"flare": {fps, throttled, off}`; after deploy: fps 24, throttled 0.
- main.js sends layout reports/heartbeats (and logs meteogram overflow) only when served from loopback (kiosk).
- Bead look kept (owner, after shots of beads=2|3; knob stays for tests).
- Before https://dashboard.blyzz.com/shots/20261226-164953-flare-fixes-before.png
  After https://dashboard.blyzz.com/shots/20261226-165604-flare-fixes-after.png

## Clock rain/snow (branch `clock-snow`, deploy/clock-snow.sh, 2026-12-26)
- What: js/flare.js draws rain beads and packed snow caps on the clock digits on `#flare-front` (z-index 50, over the
  clock only; the night shade 9999 and alerts 1000 stay above it). Prototype history: branch `clock-flare-proto`
  (v1 7189097, v2 eb5c760, approved). Rules: snow lands only where a flake's real path (fall + drift + wobble) reaches a
  surface flatter than 37 deg; counters (0 6 8 9) never get snow; small ledges do (approved as-is); caps settle to the
  angle of repose, 8 px max (tens of seconds: 2.5 px, sloughs every 10 s); units of seconds are out of the mask (rain
  and snow pass behind). Slough on a digit change: 2-3 column chunks fall straight down; flat surface -> caught (up to
  the cap), steep -> breaks into grains along the slope; passing through a glyph/counter -> unseen; 3 s max in the air.
- After the snow stops the caps stay until their digit changes (no melting yet: melt rule requested 2026-12-26).
  Under the night shade snow keeps landing (no drawing), so caps are there at 06:00.
- Off switch: `"effects": { "clock": false }` in php/flare.local.json (read every 5 min). Test: `?flare=test&...`
  has it on; `&clockfx=0` off; test knobs accel, prefill=1, seed, freeze=MS, clockdebug=1 (red solid / blue counters /
  green snow-holding surfaces), shade=S, white=0.
- Cost (real display, 15 s settle + 40 s, total CPU % of one core, 24.0 fps): about +2 points in heavy rain and in
  heavy snow (repeat runs vary +-1.5); draw 0.08 -> 0.28 ms (rain), 0.8 -> 1.0 ms (snow), worst frame 6 ms at a slough.
- Deploy 2026-12-26 (owner PASS, f6bb2af): before https://dashboard.blyzz.com/shots/20261226-160553-clock-snow-before.png
  after https://dashboard.blyzz.com/shots/20261226-161311-clock-snow-after.png (live, light rain), heavy-snow test tab
  https://dashboard.blyzz.com/shots/20261226-161431-clock-snow-after-testtab-heavy-snow.png

## Kiosk watchdog (branch `kiosk-watchdog`, deploy/kiosk-watchdog.sh, 2026-12-26)
- Incident 2026-12-26 09:41:39: i915 "GPU HANG ... in Renderer [1993]" (ecode 9:1:85dffffb, rcs0 preemption timeout), context
  reset. Firefox (up 11 days) kept running and its timers kept fetching data and posting layout records every 5 min, but the
  screen showed a frozen, broken frame. `pkill -f firefox-bin` then killed only the tab processes (the main process's
  command line is `/usr/bin/firefox --kiosk ...`), leaving Firefox on "Gah. Your tab just crashed" with nothing for the
  launcher to restart. Recovered 10:40 by stopping the launcher's firefox-bin child.
- `~/bin/dashboard-watchdog` (systemd **user** service `dashboard-watchdog`, no sudo at runtime): restarts the kiosk Firefox on
  (a) a kernel "GPU HANG" / "context reset due to GPU hang" line (`journalctl -k -f`; jim reads it through `adm`), or
  (b) a stale page heartbeat: `/var/lib/dashboard/heartbeat.json` older than 3 min. main.js posts it every 60 s from inside an
  animation frame (hidden tab: plain post) to `php/layout-log.php`, which only rewrites heartbeat.json. Armed only after a
  heartbeat from the current Firefox. Rate limit 2 min between restarts, 30 min after 6 in an hour.
  Whether animation frames stop during a GPU hang is **unverified**; (a) is the dependable trigger for that case.
- `~/bin/dashboard-kiosk-restart <reason>`: the one way to restart the kiosk Firefox (TERM the launcher's child, KILL after 15 s,
  wait for the new pid). Never `pkill -f firefox-bin`. `dashboard-kiosk-nightly.timer` runs it at 04:00 (under the shade).
- Deploy 2026-12-26 10:48 (PASS). Real restart test 10:50:37: TERM -> new Firefox 5 s later, heartbeat re-armed 1 s after start.
  The journal lines at 10:43:51-10:44:04 that read "watchdog: kernel: ... GPU HANG ... Renderer [2001]: restarting" are from
  the pre-deploy test (fake kernel log, fake restart command); the only real hang is 09:41:39.
  Main-process RSS was ~557 MB after only 10 min, about the same as after 11 days (552 MB): no slow leak seen in the parent.
- Software WebRender (`gfx.webrender.software`), measured 2026-12-26 on the real display with a second Firefox (temp profile,
  --no-remote, same page via a proxy; kiosk kept running behind it), 15 s settle + 40 s, % of one core (i5-8400T, 6 cores):
  test instance HW 64.4 / 60.7 %, SW 104.5 / 107.0 % (+43 points); its GPU render-engine time 42 / 38 % -> 0 %. Xorg CPU
  +2 points with SW. The kiosk Firefox alone: 40-43 % CPU, ~40 % GPU render engine (rain flare + meteogram).
  Not switched (owner's call). Shots: shots/20261226-105457-wr-test-hw.png, -105606-wr-test-sw.png.
- All of it logs under `dashboard-kiosk`: `journalctl -t dashboard-kiosk`. To work on Firefox by hand:
  `systemctl --user stop dashboard-watchdog` (and start it again after). Test tabs don't trip it (hidden-tab heartbeat).

## Kiosk mode (branch `kiosk`, deploy/kiosk.sh)
- 2026-12-14 08:09 the box rebooted and sat at the GDM greeter: there was no auto-login and the kiosk session had
  always been started by hand. kiosk.sh adds GDM auto-login (jim), `~/bin/dashboard-kiosk` (Firefox `--kiosk`,
  restarted if it exits; escape: `touch ~/.config/dashboard-kiosk.off`) and a profile `user.js`.
- Display number: gdm starts Xorg with `-displayfd`, so the number is not in its args. It was `:1` after the manual
  login (greeter on :0) and is `:0` with auto-login. `shot` now finds it (Xorg args → Xorg's X socket → gnome-shell
  env); `eval "$(~/bin/shot --env)"` exports DISPLAY/XAUTHORITY for xdotool.
- Login keyring with auto-login: PAM can't unlock `login.keyring` (it has jim's password; re-keyed 2026-12-13).
  Checked 2026-12-14: nothing in the session asks for it. NM Wi-Fi profiles are system-wide (psk-flags 0, no
  per-user permissions) and the active link is wired; no GNOME Online Accounts; Evolution has no accounts;
  remote desktop off; Firefox uses its own store. Only a manually started Brave or the keyring SSH agent would
  prompt. If a prompt ever shows up on the screen: disable whatever asks, or (last resort) give the login keyring an
  empty password (secrets then unencrypted at rest).

## Deploy-copy mix-up (2026-12-14)
holiday-centre.sh ran at 13:13 (PASS) after the deploy copy had been switched to branch flare. It installed main.css from
the working tree, so live main.css = flare 2f56011 = 58e7b1e + the flare rules. Those rules are inert until index.php
has the flare elements (still 58e7b1e). The holiday-centre change itself is correct (after shot 20261214-131442).
flare.sh's drift check (BASE 58e7b1e) aborted on it. Fix: flare.sh installs from the pinned TARGET 2f56011 and accepts
live == BASE or == TARGET; rollback-flare.sh restores BASE by git show. New rule in CLAUDE.md: deploy scripts install
from a pinned commit.

## Item 12: mouse pointer (2026-12-14)
- tools/cursor_check.py reads the cursor image via XFixes (shots never contain the cursor). CSS cursor:none hides it
  once the pointer moves over the page; a freshly loaded page with no motion still shows the arrow (Firefox applies
  the page cursor only on a mouse event) -> after a reboot it would show. So: CSS + unclutter-xfixes.
- jammy's unclutter-xfixes 1.5 has no --start-hidden (first deploy FAILed on it). Not needed: strace shows XFixes
  HideCursor (opcode 138, minor 29) 1.0 s after start with no motion.
- One mechanism only: ~/bin/dashboard-kiosk starts `unclutter-xfixes --timeout 1 --fork`. apt's Recommends pulled in
  unclutter-startup (/etc/X11/Xsession.d/90unclutter runs `/usr/bin/unclutter -idle 1 -root` = unclutter-xfixes,
  legacy options accepted) -> it would start a second instance at every login. Purged; the launcher is in the repo,
  logs to the journal, and the deploy verifies it. Cost: the pointer can show for the first ~4 s of a login
  (autostart delay 3 s + 1 s idle), before the dashboard is up anyway.
- A cursor hidden by XFixesHideCursor still reports its image via XFixesGetCursorImage: the unclutter part is
  verified by tracing its HideCursor request, and by eye after a reboot.

## Item 13: meteogram without the wind panel (2026-12-14)
- `yr.sh` deletes every group after the temperature/precipitation panel (found by its `temperature-curve-gradient`):
  the wind graph and the wind-direction arrow row. If the panel isn't found, the run fails and the last good yr.svg stays.
- The plot is stretched 1.6x vertically (option (a) of three mocked on the real display; (b) = remove only, leaves
  ~85 px empty; (c) = scale the whole panel, squashes text and icons). Lines/bars/curve get `scale(1 1.6)` +
  `vector-effect="non-scaling-stroke"`; text and icons keep their size and are only moved.
- `viewBox="0 0 782 250"`, `height="250"`: the SVG now scales to its column. Before, with no viewBox, it was drawn 1:1
  and **clipped on the right** whenever the left column's text (e.g. "MODERATE RAIN") narrowed the column to 743 px
  (2b log: 782/781/743 alternating on 2026-12-14); the right precip axis was cut off. Note the 2b monitor's `content`
  numbers assumed scaling, so for those records they were 0.95x the real (clipped) drawing.
- The `<object>` is no longer 782x391 with transparent padding over the clock row; its box now fits the top row.
- Mocks: https://dashboard.blyzz.com/shots/20261214-224233-meteogram-mock-current.png ,
  -224142-meteogram-mock-b, -224157-meteogram-mock-a, -224213-meteogram-mock-c (same URL pattern).
  Mock (a) at the 743-px column: content 726x233 at y 31..264, no content_overflow flags.
- **2b baseline since item 13 (deploy 2026-12-15 09:56:58, `meteogram-plot.sh`):** `svg.viewBox` "0 0 782 250",
  container 782 wide: `object` 782x250 at y=24, `content` 759x246 at x=550, y=26..272. Inside the top row (bottom 276),
  24 px clear of the clock row (296); all `content_overflow` and `overflow` flags false. The drawing now scales with
  the column, so a narrower column (743 px when the left text is long) gives about 0.95x: mock 726x233 at y=31..264.
  Report deviations from these two; any `taller_than_row`/`overlaps_clock`/`off_screen` is now a real regression.
  Before: https://dashboard.blyzz.com/shots/20261215-095658-meteogram-before.png
  After: https://dashboard.blyzz.com/shots/20261215-095826-meteogram-after.png
- Deploy-check pitfall: under `set -o pipefail`, `curl URL | grep -q PATTERN` fails at random once the body is bigger
  than the 64 KB pipe buffer (grep exits at the first match, curl gets EPIPE, exit 23): 11/40 on yr.svg (116 KB).
  meteogram-plot.sh's only FAIL was this; the served file was correct. Fetch to a file, then grep.
