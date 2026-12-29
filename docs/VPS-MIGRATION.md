# Moving the server to a new VPS

A runbook for rebuilding this deployment on a fresh machine (Hostinger or anywhere else).
It describes the server as it actually runs today, not an idealised setup.

Read [DATABASE.md](DATABASE.md) and [BACKUP.md](BACKUP.md) alongside this: they cover the
data layout and the backup format in more depth, and this document does not repeat them.

> **Four things are not in git.** `.env`, `mongodb/`, `backend/uploads/` and
> `backend/backups/` are all gitignored. Cloning the repo on the new box gives you the code
> and nothing else. Every one of them except `backups/` has to be carried across by hand.

---

## 1. What is running

| Piece | Detail |
|---|---|
| Repo | `/root/jusail/wazeer` |
| Backend | Node/Express, `backend/server.js`, listens on **7201** |
| Frontend | production build served by `vite preview` on **4200** (`npm run serve`; see §8) |
| Database | MongoDB 7 in Docker, container `wazeer-mongo`, published on **127.0.0.1:27018** |
| Process manager | pm2, units `wazeer-backend` and `wazeer-frontend`, boot via `pm2-root.service` |
| Web server | nginx 1.24 + Certbot |
| Public site | `https://fwr.limecodelabs.com` → `localhost:4200` |
| Public API | `https://fwrbe.limecodelabs.com` → `localhost:7201` |
| Nightly backup | root crontab → S3 `s3://pd-lifeos-backup/wazeer-backup/` |

Versions on the current box — match the major versions, especially Node:

```
node    v26.14.0        (via nvm, at /root/.nvm/versions/node/v26.14.0/bin/node)
npm     11.21.3
pm2     6.0.14
docker  29.8.0 / compose v5.5.1
nginx   1.24.0 (Ubuntu)
```

The frontend reaches the API through Vite's dev proxy (`/api` → `localhost:7201`), so the
browser only ever talks to `fwr.limecodelabs.com`. `fwrbe.limecodelabs.com` exists and works
but the app does not depend on it day to day.

---

## 2. Before you start

Point these at the new IP only at cutover (§7), not now:

- `fwr.limecodelabs.com`
- `fwrbe.limecodelabs.com`

You will need, copied across securely (never by email or chat):

- `backend/.env` from the old server
- SSH access to both machines

---

## 3. Base software on the new VPS

```bash
apt update && apt upgrade -y
apt install -y nginx rsync curl git

# Certbot via snap, which is how the current server has it (snap keeps itself updated and
# owns the renewal timer). Do not also install the apt packages — two certbots fighting
# over the same certificates is a bad afternoon.
snap install --classic certbot
ln -sf /snap/bin/certbot /usr/bin/certbot

# Node 26 via nvm, as root. pm2 (ecosystem.config.js) and cron both use its absolute path,
# so it does not have to be nvm's default — see §6.
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash
source ~/.nvm/nvm.sh
nvm install 26.14.0
nvm alias default 26.14.0

npm install -g pm2

# Docker + compose plugin
curl -fsSL https://get.docker.com | sh
```

Check that `node -v` prints `v26.14.0` and note the absolute path:

```bash
which node      # expect /root/.nvm/versions/node/v26.14.0/bin/node
```

If the version differs, `NODE_BIN` in `ecosystem.config.js` and §6's crontab lines must use
*your* path, not the one quoted in this document.

---

## 4. Code, configuration and dependencies

```bash
mkdir -p /root/jusail && cd /root/jusail
git clone <repo-url> wazeer
cd wazeer
```

> The old server's `.git/config` has a **GitHub personal access token embedded in the remote
> URL**. Do not copy `.git/` across. Clone fresh, and take the opportunity to rotate that
> token — anything that can read that file has push access to the repo.

Copy `backend/.env` from the old server, then review it:

| Variable | On migration |
|---|---|
| `PORT` | keep `7201` |
| `MONGODB_URI` | keep `mongodb://127.0.0.1:27018/wazeer` — note **27018**, not 27017 |
| `JWT_SECRET` | keep it to preserve logins; change it to force everyone to sign in again |
| `S3_BUCKET`, `S3_REGION`, `S3_PREFIX` | keep |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | keep |
| `BACKUP_KEEP`, `BACKUP_MAX_AGE_HOURS` | keep |
| `SMS_*`, `BACKUP_ALERT_*` | keep |
| `CORS_ORIGINS` | **only if the domain changes** — see §8 |

`backend/.env.example` documents every variable including the optional ones.

Install dependencies:

```bash
cd /root/jusail/wazeer/backend  && npm install
cd /root/jusail/wazeer/frontend && npm install
```

---

## 5. The data

Three separate things move: the database, the uploaded images, and nothing else.
`backend/backups/` holds only pre-restore safety snapshots and can be left behind.

### Database

Start an empty MongoDB first:

```bash
cd /root/jusail/wazeer
mkdir -p mongodb && chown -R 999:999 mongodb    # the image runs mongod as uid 999
docker compose up -d
docker compose logs --tail 20
```

Then pick one of two routes.

**Route A — the app's own backup (recommended).** It is the tested path, it carries the
uploads in the same file, and it validates everything before writing.

1. On the old server, Settings → Backup → **Download**, or `npm run backup:now` to push a
   fresh one to S3.
2. On the new server, once the app is up (§6), Settings → Backup → **Restore** and upload
   that zip.

The zip contains `manifest.json`, `db/<collection>.ndjson` and `uploads/<file>`. Restore
replaces all data, validates the whole archive before touching anything, and rolls back to a
safety snapshot if applying fails.

**Route B — copy the raw data directory.** Faster for a large database, but both mongods
must be **stopped**, or you will copy a torn file set.

```bash
# old server
cd /root/jusail/wazeer && docker compose down
rsync -avz --progress mongodb/ root@NEW_IP:/root/jusail/wazeer/mongodb/

# new server
chown -R 999:999 /root/jusail/wazeer/mongodb
docker compose up -d
```

Route B does **not** carry the uploads. Copy them separately (and do this for Route A too if
you restored from a zip made before the latest uploads):

```bash
rsync -avz --progress /root/jusail/wazeer/backend/uploads/ \
      root@NEW_IP:/root/jusail/wazeer/backend/uploads/
```

Roughly 500 MB of `mongodb/` and 12 MB of uploads today; the database itself is only ~2 MB
of documents, the rest is WiredTiger's preallocated files.

---

## 6. Processes, web server and cron

### pm2

`ecosystem.config.js` in the repo root defines both apps, so:

```bash
cd /root/jusail/wazeer
pm2 start ecosystem.config.js
pm2 save          # writes the process list pm2 restores on boot
pm2 startup       # prints a command — run it, then `pm2 save` again
systemctl is-enabled pm2-root    # expect: enabled
```

`pm2 save` is the step people forget. Without it the apps do not come back after a reboot.

### nginx

Create `/etc/nginx/sites-available/fwr` and `fwrbe`. Start from the plain HTTP form and let
Certbot add the TLS block — do not hand-copy the old `listen 443` stanzas, since they
reference certificate paths that do not exist yet.

```nginx
# /etc/nginx/sites-available/fwr
server {
    listen 80;
    server_name fwr.limecodelabs.com www.fwr.limecodelabs.com;

    location / {
        proxy_pass http://localhost:4200;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        client_max_body_size 100M;
        proxy_connect_timeout 300s;
        proxy_read_timeout 300s;
        proxy_send_timeout 300s;
    }
}
```

`fwrbe` is the same with `server_name fwrbe.limecodelabs.com www.fwrbe.limecodelabs.com`
and `proxy_pass http://localhost:7201`.

```bash
ln -s /etc/nginx/sites-available/fwr   /etc/nginx/sites-enabled/
ln -s /etc/nginx/sites-available/fwrbe /etc/nginx/sites-enabled/
nginx -t && systemctl reload nginx
```

`client_max_body_size 100M` is load-bearing: backup restores and image uploads both go
through it, and the default 1 MB would reject them.

### TLS

Only after DNS points at the new box:

```bash
certbot --nginx -d fwr.limecodelabs.com -d www.fwr.limecodelabs.com
certbot --nginx -d fwrbe.limecodelabs.com -d www.fwrbe.limecodelabs.com
systemctl list-timers | grep certbot      # expect snap.certbot.renew.timer, active
```

### Cron

Two entries, both using the **absolute** Node path because cron has no nvm in its PATH.
Add them with `crontab -e`:

```cron
# Wazeer (FWR Recyclers) nightly backup -> s3://pd-lifeos-backup/wazeer-backup/
# 18:20 UTC is 23:50 Asia/Colombo
20 18 * * * cd /root/jusail/wazeer/backend && /root/.nvm/versions/node/v26.14.0/bin/node scripts/run-cloud-backup.js >> /var/log/wazeer-backup.log 2>&1
# Freshness watchdog, 01:40 UTC / 07:10 Colombo
40 1 * * * cd /root/jusail/wazeer/backend && /root/.nvm/versions/node/v26.14.0/bin/node scripts/check-cloud-backup.js --quiet >> /var/log/wazeer-backup.log 2>&1
```

> **Remove these from the old server's crontab at cutover.** Both machines write to the same
> S3 prefix with `BACKUP_KEEP=15`, so if both keep running they will prune each other's
> backups and you will end up with roughly half the history you think you have — some of it
> from a server nobody is using any more.

---

## 7. Cutover

1. Build and test everything on the new box while DNS still points at the old one. Reach it
   by IP, or add a hosts-file entry locally.
2. Tell staff to stop entering data.
3. On the old server: `pm2 stop wazeer-backend wazeer-frontend` so nothing more is written.
4. Take a **final** backup and restore it on the new box (§5). This is the one that counts —
   everything before it was a rehearsal.
5. Repoint DNS. Lower the TTL a day in advance if you can.
6. Run Certbot on the new box.
7. Work through §9.
8. Remove the backup cron lines from the old server.
9. Leave the old VPS powered off but **not deleted** for a week.

---

## 8. Things that will bite you

**The frontend is a build served by `vite preview`.** `ecosystem.config.js` runs
`npm run serve`, which builds into `frontend/dist` and then serves it on 4200, proxying
`/api` to the backend. (Until 29 Dec 2026 it ran the dev server, whose live-reload connection
reloaded users' pages whenever a phone woke up, losing unsaved work.) Consequences:

- `frontend/vite.config.js` has `allowedHosts: ['fwr.limecodelabs.com']` for both the dev
  server and preview. **If the domain changes, add it here or every request is refused with a
  host-check error** — which looks like a blank page, not an obvious misconfiguration.
- Frontend changes show only after `pm2 restart wazeer-frontend`, which rebuilds (~10 s).

**MongoDB has no authentication.** It is safe only because the port is published on
`127.0.0.1:27018`. Never change that to `0.0.0.0`, and make sure the new VPS firewall allows
only 22, 80 and 443 from outside.

**The bind mount must be owned by `999:999`.** The mongo image runs as uid 999. Get this
wrong and the container restart-loops with a permissions error.

**Never run `git clean -xdf` in this repo.** It deletes ignored files, which here means the
database, the uploads and `.env`.

**`CORS_ORIGINS` defaults to the current domains.** The default covers
`fwr.limecodelabs.com`, `fwrbe.limecodelabs.com` and `localhost:4200`. A new domain means
setting `CORS_ORIGINS` explicitly in `.env` — the app itself is same-origin so it will seem
to work, and only other sites' requests break.

**`TRUST_PROXY` must stay at 1.** With nginx in front, `req.ip` is the proxy's own address
without it, and the login throttle then treats every caller on the internet as one user.

**Keep `JWT_SECRET` if you want sessions to survive.** Changing it signs everyone out,
which is a reasonable thing to want at a migration — just decide deliberately.

---

## 9. Verification

Work down this list on the new server. The counts are from **2026-12-06**; they will have
grown, but nothing should be *missing*.

```bash
# processes
pm2 list                      # both online, restart count 0
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:7201/api/transactions   # 401 = up, auth working
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:4200/                   # 200

# database
docker exec wazeer-mongo mongosh "mongodb://127.0.0.1:27017/wazeer" --quiet --eval '
  db.getCollectionNames().sort().forEach(c=>print(c.padEnd(22)+db.getCollection(c).countDocuments({})));'
```

| Collection | Count on 2026-12-06 |
|---|---|
| transactions | 1432 |
| expenses | 1166 |
| sales | 179 |
| salaryrecords | 134 |
| suppliers | 118 |
| closingstocks | 109 |
| materials | 68 |
| tags | 58 |
| incomes | 32 |
| customers | 20 |
| employees | 20 |
| files | 9 |
| folders | 6 |
| users | 5 |
| ledgerentries | 4 |
| incometags | 3 |
| parties | 1 |

Then in the browser:

- [ ] `https://fwr.limecodelabs.com` loads over HTTPS with a valid certificate
- [ ] Log in as super admin
- [ ] Purchases and Sales list, with both date columns populated
- [ ] P/L and Stock show figures, not zeroes
- [ ] Files tab — an uploaded image actually displays (proves `uploads/` came across)
- [ ] Record a test purchase, confirm it saves, then delete it
- [ ] Settings → Backup → Download produces a valid zip
- [ ] `npm run backup:check` reports a recent backup

Finally, force one nightly run rather than waiting for midnight:

```bash
cd /root/jusail/wazeer/backend && npm run backup:now && npm run backup:check
```

---

## 10. Rollback

Until the old VPS is deleted, rollback is just: point DNS back, `pm2 start wazeer-backend
wazeer-frontend` on the old box, and restore its backup cron lines. Anything entered on the
new server after cutover will not exist there, so take a backup from the new box first if
there is any chance of going back.
