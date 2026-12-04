# Installation guide

## Option A — Docker Compose (recommended)

### Requirements

- Linux VPS or local machine with Docker Engine 24+ and Compose v2.
- 2 vCPU / 2 GB RAM minimum for 100–1,000 monitors (4 GB recommended if using PostgreSQL on the same host).
- Outbound HTTPS/TCP/ICMP/DNS access from the worker.
- A domain name and TLS reverse proxy for production.

### 1. Get the code

```bash
git clone <your-repository-url> pulsewatch
cd pulsewatch
```

### 2. Create configuration

```bash
cp .env.example .env
```

Generate secrets:

```bash
openssl rand -base64 48   # AUTH_SECRET
openssl rand -hex 32      # APP_ENCRYPTION_KEY (must be 64 hex chars)
```

Edit `.env`:

```dotenv
POSTGRES_PASSWORD=<strong database password>
APP_PORT=3000
APP_URL=https://status.example.com
AUTH_URL=https://status.example.com
AUTH_SECRET=<base64 secret>
APP_ENCRYPTION_KEY=<64 hex chars>
RETENTION_DAYS=90
WORKER_CONCURRENCY=10
WORKER_LOCATION=public-1
WORKER_ALLOW_PRIVATE_TARGETS=false
SMTP_HOST=                        # optional
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=
SMTP_PASSWORD=
SMTP_FROM=PulseWatch <alerts@example.com>
```

Never commit `.env`. Back up `APP_ENCRYPTION_KEY` separately: losing it makes stored channel credentials and monitor auth secrets unreadable.

### 3. Start

```bash
docker compose up -d --build
```

Compose starts:

1. `db` — PostgreSQL 17 with health check.
2. `migrate` — applies Drizzle migrations once, then exits successfully.
3. `web` — Next.js dashboard/API on port 3000.
4. `worker` — scheduler and monitoring engine.

Check status:

```bash
docker compose ps
docker compose logs --tail=100 migrate
docker compose logs -f web
docker compose logs -f worker
curl -s http://localhost:3000/api/health | jq
```

`/api/health` should report `database: connected` and at least one healthy worker. A `degraded` status with zero workers means the web is up but checks are not running.

### 4. Create the first account

Open `http://localhost:3000/register` and create a workspace. The first user becomes workspace Owner.

Alternatively seed a development workspace (never in production):

```bash
docker compose exec web npm run db:seed
```

Requires `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD` in `.env`/environment and `ALLOW_SEED=true` if `NODE_ENV=production`. No check history is fabricated.

### 5. Email alerts (Resend recommended, or SMTP)

**Resend is configured per workspace, not in `.env`:**

1. Sign in as Owner/Admin of the workspace.
2. Open **Settings -> Email delivery**.
3. Enter the Resend API key and the verified From address, then save.
4. Add recipients in **Alert Channels -> Email -> Recipients**.
5. Use **Alert Channels -> Email -> Test**.

The key is encrypted at rest and is never returned by the API. Each workspace uses its own key; switching workspaces does not reuse another workspace's credential. The sending domain must be verified in Resend.

**SMTP fallback:** set `SMTP_*`. If neither a workspace Resend key nor SMTP is configured, email delivery is logged as failed and other channels continue to work.

No Redis or Resend key is required at build time.

### 6. Verify monitoring

1. Create an HTTP monitor for a public URL (e.g. `https://example.com`) with a 60-second interval.
2. Wait for the first scheduled check or press **Check now**.
3. Open the monitor detail page and confirm check history and response time.
4. Send a test in-app notification from **Alert Channels**.

## Option B — Manual installation

### Requirements

- Node.js 20.9+ (22 LTS recommended).
- PostgreSQL 15+ (17 recommended) with a dedicated database/user.
- `pg_dump`/`pg_restore` for backups.
- Linux packages: `ca-certificates`, `curl`, `iputils-ping`, `postgresql-client` for full functionality.

### Steps

```bash
createdb pulsewatch
createuser pulsewatch --pwprompt
psql -c "GRANT ALL PRIVILEGES ON DATABASE pulsewatch TO pulsewatch;"

npm ci
cp .env.example .env
# Edit DATABASE_URL, AUTH_SECRET, APP_ENCRYPTION_KEY, APP_URL

npm run db:migrate
npm run build
npm run start            # web, port 3000
npm run worker           # separate process/service
```

Run both processes under systemd or a supervisor. Example systemd unit for the worker:

```ini
[Unit]
Description=PulseWatch monitoring worker
After=network-online.target postgresql.service
Wants=network-online.target

[Service]
WorkingDirectory=/opt/pulsewatch
EnvironmentFile=/opt/pulsewatch/.env
ExecStart=/usr/bin/npm run worker
Restart=always
RestartSec=5
KillSignal=SIGTERM
TimeoutStopSec=30
User=pulsewatch
Group=pulsewatch

[Install]
WantedBy=multi-user.target
```

Web unit: same with `ExecStart=/usr/bin/npm run start` and `Environment=PORT=3000`.

## Option C — Local development with embedded PostgreSQL

This workspace ships PGlite, a WebAssembly build of PostgreSQL, exposed over the PostgreSQL wire protocol:

```bash
npm install
cp .env.example .env.local
# DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55432/postgres
# AUTH_SECRET=...
# APP_ENCRYPTION_KEY=...
npm run db:start          # terminal 1
npm run db:migrate
npm run db:seed           # optional
npm run worker            # terminal 2
npm run dev               # terminal 3
```

Or `npm run dev:all`. PGlite is single-connection multiplexed and not intended for production. It can report transient `portal does not exist` errors under concurrent sessions; retry. Use real PostgreSQL for production and load tests.

## Upgrade procedure

```bash
docker compose exec web npm run backup
git pull
docker compose build
docker compose run --rm migrate
docker compose up -d
curl -s http://localhost:3000/api/health
```

Migrations are additive where possible. Always back up first.

## First-run checklist

- [ ] `.env` contains strong unique `AUTH_SECRET`, `POSTGRES_PASSWORD`, `APP_ENCRYPTION_KEY`
- [ ] `APP_URL` matches the public URL exactly (scheme + host)
- [ ] Migrations applied; `migrate` service exited 0
- [ ] `/api/health` shows database connected and a healthy worker
- [ ] First owner account created
- [ ] At least one monitor has a real check result
- [ ] At least one alert channel tested end-to-end
- [ ] SMTP configured or deliberately omitted
- [ ] TLS/reverse proxy in front of port 3000
- [ ] Automated `pg_dump` backup scheduled and restore tested
- [ ] `APP_ENCRYPTION_KEY` stored in a secrets manager / offline vault
