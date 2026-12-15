# Rules for agents working on this repo

**This repo is PUBLIC.** Everything committed is visible to the world, forever (history included).

## Layout
Paths mirror the server:
- `var/www/html/` → `/var/www/html` (Apache docroot, PHP; `index.php` is the DirectoryIndex)
- `usr/local/bin/dashboard/` → `/usr/local/bin/dashboard` (backend; root cron runs `call.sh`, `yr.sh` every 5 min)
- `home/jim/bin/shot` → `~/bin/shot` on the dashboard (screenshot tool). `etc/apache2/conf-available/` → Apache snippets.

Runtime output (`json/`, `current/`, `48h/`, `daily/`, generated `img/*.svg`, `shots/`) is gitignored. Do not commit it.

## Hard rules
1. **Never commit secrets.** API keys, DB credentials, tokens, exact lat/long, internal hostnames/IPs go in
   `config.local.sh` / `php/config.local.php` (gitignored). Only `config.example.*` (blank values) is committed.
   Run a secret grep on the staged diff before every commit.
2. **Back up before editing live.** On the server, before any change:
   `tar -czf ~/backups/html-$(date +%Y%m%d-%H%M%S).tar.gz -C / var/www/html usr/local/bin/dashboard`
   and confirm it lists (`tar -tzf`).
3. **Never edit live without a commit.** Change the repo first, commit, then deploy that commit. No hand edits on
   the server. If live has drifted from the repo, sync live → repo (as its own commit) before changing anything.
4. **Screenshots for every visual change.** Capture the real display (not a desktop browser approximation)
   before and after; attach both to the commit/PR.
5. **Do not push, rewrite history, or rotate/touch secrets without explicit approval from the owner.**
6. **Deploy scripts install from a pinned commit**, never the working tree: `git show <TARGET>:<path>` into a temp dir,
   install from there, verify live == TARGET. Drift checks compare live against a pinned BASE commit the same way.
   (2026-12-14: holiday-centre.sh installed from the working tree while the deploy copy had branch flare checked out,
   so live main.css got flare's version.)

## Screenshot procedure (every visual change)
Tool: `~/bin/shot <label>` on the dashboard, run as jim over SSH (`ssh jim@dashboard.blyzz.com '~/bin/shot <label>'`).
It grabs the live X11 root window of the seat0 session (the image actually sent to HDMI-1, 1360x768), not a
headless render. It refuses blank or wrong-size captures and prints the shot URL. Output goes to
`https://dashboard.blyzz.com/shots/` (`latest.png`, `index.json`; 200 kept).

1. `shot <name>-before`. Look at it and confirm it shows the dashboard, not a lock screen or a dialog.
2. Make the change (backup → commit → deploy, per the rules above).
3. Wait for the display to re-render the change. A reload alone is not enough: the page polls on timers (data every
   5 min, forecast image refresh), so wait until the changed element has visibly updated. If the change needs a
   page reload, trigger it explicitly and wait ~10 s. Use a cache-bypassing reload:
   `eval "$(~/bin/shot --env)"; xdotool search --name "Dashboard — Mozilla Firefox" windowactivate --sync key ctrl+shift+r`
   (`shot --env` finds the session's display and Xauthority: `:0` with auto-login, `:1` after a manual login).
   A plain F5 kept the old `main.js` on 2026-12-13. `index.php` now adds `?v=<mtime>` to `main.js`/`main.css`, but files
   loaded by JS (SVGs, JSON) still rely on their own cache-busting. Confirm in the Apache access log that the new asset was fetched.
4. `shot <name>-after` and look at it.
5. Report both URLs (before + after) in the commit message / PR / report. Use the same `<name>` for both.

Notes: the clock means no two shots are pixel-identical, so compare the changed region only. Don't run
`shot` in a tight loop. It is for evidence, not monitoring.
