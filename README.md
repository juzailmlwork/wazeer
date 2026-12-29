# Wazeer — FWR Recyclers

The internal management app for **FWR Recyclers**, a scrap-recycling business running two
yards, **Hospital** and **Nayawala**. Staff record the scrap they buy and sell, and the money
around it — expenses, income, salaries, stock counts, documents and loans. Live at
<https://fwr.limecodelabs.com>.

What the app does, tab by tab, with its data model and API, is in [PLAN.md](PLAN.md).

## Stack

| Part | Technology |
|---|---|
| Frontend | React 18 + Vite 5, in `frontend/`. Installable as an app (PWA). |
| Backend | Node.js + Express 4 + Mongoose 8, in `backend/` |
| Database | MongoDB 7 in Docker (`docker-compose.yml`), data in `./mongodb` |
| Runtime | **Node 26** (LTS), pinned in `ecosystem.config.js` and the backup cron jobs |
| PDFs | Built in the browser with jsPDF (`frontend/src/utils/pdf.js`) |

## Running it locally

You need Node 26 and Docker.

```bash
# 1. The database, on 127.0.0.1:27018
docker compose up -d

# 2. The backend, on the PORT in backend/.env (7201)
cd backend
cp .env.example .env          # then set JWT_SECRET
npm install
npm run dev

# 3. The frontend, on http://localhost:4200
cd ../frontend
npm install
VITE_API_PROXY=http://localhost:7201 npm run dev
```

The frontend calls `/api/...` on its own origin and Vite passes those calls to the backend,
so the two never need CORS between them. Without `VITE_API_PROXY` the proxy points at port
7200, not the backend's 7201.

On a fresh database the backend creates two accounts, **`superadmin`** and **`admin`**, both
with the password `admin123`. Change both straight away.

## Production

One VPS runs everything:

- **pm2** keeps the backend and the frontend running, defined in
  [ecosystem.config.js](ecosystem.config.js). The frontend is a **production build**
  (`npm run serve`: `vite build` then `vite preview` on 4200), rebuilt each time pm2 starts
  it. After changing frontend code, `pm2 restart wazeer-frontend` (about 10 seconds). Never
  point pm2 back at `npm run dev`: the dev server reloads every open page when a phone wakes
  up or the code changes, which threw away unsaved work.
- **nginx** sends `fwr.limecodelabs.com` to the frontend (4200) and `fwrbe.limecodelabs.com`
  to the backend (7201), with TLS from Certbot.
- **cron** backs up the database and uploaded files to S3 every night at 23:50 Colombo time,
  and sends an SMS if it fails or never runs.

After changing backend code, restart it with `pm2 restart wazeer-backend`. Frontend changes
take effect without a restart. Changing the Node version needs more than a restart — see the
comment at the top of `ecosystem.config.js`.

## Documentation

| Document | Covers |
|---|---|
| [PLAN.md](PLAN.md) | Features, roles, data model and API |
| [docs/APPROVALS.md](docs/APPROVALS.md) | Pending, approved and rejected records, and what counts towards figures |
| [docs/AUTH.md](docs/AUTH.md) | Sign-in, one-time passwords, the login throttle and CORS |
| [docs/LEDGER.md](docs/LEDGER.md) | The Payable and Receivable ledgers |
| [docs/BACKUP.md](docs/BACKUP.md) | Backup, restore, remote storage and the nightly job |
| [docs/DATABASE.md](docs/DATABASE.md) | The MongoDB container and its data directory |
| [docs/VPS-MIGRATION.md](docs/VPS-MIGRATION.md) | Rebuilding this deployment on a new server |

## Take care

- **Never run `git clean -xdf` here.** It deletes ignored files, which includes the database
  (`mongodb/`), the uploaded files (`backend/uploads/`) and `backend/.env`.
- **MongoDB has no password.** It is safe only because it listens on `127.0.0.1`. Never
  publish its port on `0.0.0.0`.
- **Backups contain password hashes.** Treat a backup zip as sensitive.
