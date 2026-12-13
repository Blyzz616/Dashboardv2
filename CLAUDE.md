# Rules for agents working on this repo

**This repo is PUBLIC.** Everything committed is visible to the world, forever (history included).

## Layout
Paths mirror the server:
- `var/www/html/` → `/var/www/html` (Apache docroot, PHP; `index.php` is the DirectoryIndex)
- `usr/local/bin/dashboard/` → `/usr/local/bin/dashboard` (backend; root cron runs `call.sh`, `yr.sh`, `db_write.sh` every 5 min)

Runtime output (`json/`, `current/`, `48h/`, `daily/`, generated `img/*.svg`) is gitignored. Do not commit it.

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
