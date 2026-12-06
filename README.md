# PulseWatch

Self-hosted uptime, incident and SLA monitoring — an UptimeRobot alternative you can run on one VPS.

PulseWatch performs real checks from an independent background worker, stores every result in PostgreSQL, opens incidents only after configurable failure thresholds, alerts the channels your team uses, and reports time-weighted uptime with explicit no-data handling.

![Overview dashboard](screenshots/dashboard.png)

## What is implemented

- **Monitoring engine**: HTTP/HTTPS, API, keyword, ping, TCP, DNS, SSL certificate, domain expiration (RDAP) and heartbeat/cron monitors. HTTP checks verify TLS by default, retry one transient timeout/connection reset, and support a per-monitor TLS-verification toggle for sites that serve valid content on an expired certificate. Monitors page includes **Bulk timeout** for applying one timeout to every monitor in the workspace; SSL expiry is tracked separately by SSL monitors.
- **Durable scheduling**: PostgreSQL-backed job queue with `FOR UPDATE SKIP LOCKED`, unique dedupe keys, worker leases, crash recovery and independent worker processes. No Redis dependency.
- **Incident lifecycle**: failure threshold → confirmation check → incident; recovery threshold → resolution. Severity, acknowledgement, assignment, root cause, downtime classification, internal notes, public updates, full timeline and CSV export.
- **Alerting**: email via Resend or SMTP, Telegram, Slack, Teams, Discord, signed webhooks and in-app notifications. Resend credentials are encrypted per workspace. Alert delay, repeat interval, escalation levels, schedules, per-monitor routing and delivery logs.
- **Maintenance windows**: one-time and DAILY/WEEKLY recurring windows, timezone-aware display, notification suppression and separate maintenance accounting.
- **SLA/KPI reporting**: actual and adjusted uptime, downtime budget, MTTR, MTTD, MTBF, average/P95 response, SLA compliance, downtime classification exclusions and CSV/XLSX/PDF export.
- **Status pages**: public or private, password protection, branding, custom domain field, selected services, grouped services, 90-day uptime bars, incident updates and scheduled maintenance. Technical details are never exposed.
- **Teams and security**: owner/admin/operator/viewer RBAC, workspace isolation, invitations, API keys, audit logs, AES-256-GCM encryption for secrets, bcrypt passwords, CSRF origin checks, rate limits, security headers, SSRF protection after DNS resolution and redirects, and a private-agent mode for internal targets. Each new registration gets its own workspace; monitors, incidents, reports, exports and status pages are scoped to the active workspace, so two users in separate workspaces never see each other's data.
- **Operations**: Docker Compose deployment, migrations, backup/restore scripts, health endpoint, worker heartbeats, queue metrics, retention cleanup, seed script and automated tests.

## Screenshots

| | |
| --- | --- |
| ![Monitors](screenshots/monitors.png) | ![Monitor detail](screenshots/monitor-detail.png) |
| ![Reports](screenshots/reports.png) | ![Per-workspace Resend configuration](screenshots/settings-email.png) |
| ![Bulk timeout](screenshots/bulk-timeout.png) | ![Alert channels](screenshots/alerts.png) |

## Quick start with Docker Compose

Requirements: Docker Engine 24+ and Docker Compose v2.

```bash
cp .env.example .env
# Generate strong secrets:
#   openssl rand -base64 48        -> AUTH_SECRET
#   openssl rand -hex 32           -> APP_ENCRYPTION_KEY
#   choose a POSTGRES_PASSWORD
# Edit .env and set POSTGRES_PASSWORD, AUTH_SECRET, APP_ENCRYPTION_KEY, APP_URL
docker compose up -d --build
docker compose ps
```

Open `http://localhost:3000` and create the first account from `/register`. Migrations run automatically in the one-shot `migrate` service before the web and worker services start.

Useful commands:

```bash
docker compose logs -f web
docker compose logs -f worker
docker compose exec -T web npm run backup
docker compose down            # keep data
docker compose down -v         # destroy database volume (dangerous)
```

The worker is a separate service and can be scaled independently:

```bash
docker compose up -d --scale worker=3
```

## Local development

Requirements: Node.js 20.9+ and a PostgreSQL-compatible database. For a zero-install local database, this repo includes a PGlite (PostgreSQL compiled to WebAssembly) socket server.

```bash
npm install
cp .env.example .env.local
# Set DATABASE_URL to the local PGlite server, plus AUTH_SECRET and APP_ENCRYPTION_KEY.
npm run db:start           # terminal 1: PGlite on 127.0.0.1:55432
npm run db:migrate
npm run db:seed            # owner, workspace and default in-app channel (requires SEED_ADMIN_*)
npm run worker             # terminal 2: monitoring worker
npm run dev                # terminal 3: Next.js
```

One-command development (starts database, web and worker):

```bash
npm run dev:all
```

### Local seed

`npm run db:seed` creates a workspace, an owner account and the default in-app channel. It does **not** create demo/example monitors or fabricate check history. Credentials come from `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` in your local env file.

### BOO production monitors

`npm run db:add-boo` adds the eight BOO production URLs (`aihub.boo.vn`, `boo.vn`, `booshirt.vn`, `cdp.boo.vn`, `glados.boo.vn`, `n8n.boo.vn`, `noibo.boo.vn`, `pos.boo.vn`) at a **5-minute interval** and routes group alerts to Resend and in-app. It creates an email channel only when the workspace has a Resend key and `ALERT_EMAIL_TO` is set.

Resend credentials are configured per workspace in **Settings → Email delivery**. The key is encrypted at rest; each workspace has its own key and switching workspaces never reuses another workspace's credential. Recipients remain in **Alert Channels → Email → Recipients**.

## Automated tests

```bash
npm test                 # 36 unit + integration tests
npm run typecheck
npm run build
npm run test:integration
```

The integration suite runs against `DATABASE_URL` and creates isolated workspaces that are removed afterwards. Stop a live worker before running queue tests locally; in CI there is no worker.

## Repository layout

```text
src/app/              Next.js App Router pages and API route handlers
src/components/       Design system, app shell, charts, forms
src/db/               Drizzle schema and pooled database client
src/lib/              Monitoring engine, queue, alerts, SLA, security, exports
src/worker/           Independent scheduler + job consumer process
drizzle/              Generated SQL migrations
scripts/              Migrate, seed, load test, backup/restore, screenshots
tests/                Vitest unit and integration tests
docs/                 Architecture, install, deployment, API and user docs
```

## Documentation

- [Architecture and decisions](docs/ARCHITECTURE.md)
- [Design system](docs/DESIGN_SYSTEM.md)
- [Database design](docs/DATABASE.md)
- [Installation](docs/INSTALL.md)
- [Deployment](docs/DEPLOYMENT.md)
- [API](docs/API.md) and live docs at `/api/docs`
- [Backup and restore](docs/BACKUP_RESTORE.md)
- [Security](docs/SECURITY.md)
- [Testing and acceptance](docs/TESTING.md)
- [Troubleshooting](docs/TROUBLESHOOTING.md)
- [User guide](docs/USER_GUIDE.md)

## Technology decisions

| Requirement | Implementation |
| --- | --- |
| Frontend | Next.js 15, React 19, TypeScript, Tailwind CSS, shadcn-style Radix components, Recharts, Lucide, Inter |
| Backend | Next.js route handlers (Node runtime), independent TypeScript worker |
| Email | Resend API (recommended) or SMTP; per-channel recipient lists |
| Database | PostgreSQL 17 in production; PGlite 0.6 (PostgreSQL 19 WASM) for local development |
| Authentication | Auth.js v5 credentials, JWT session cookie, database-backed user/role checks on every request |
| Queue | PostgreSQL durable queue instead of Redis + BullMQ — one fewer service to operate, transactional job creation with monitor scheduling, `FOR UPDATE SKIP LOCKED`, leases and dedupe |
| Charts | Recharts with aggregated hourly/daily data for long ranges |
| Deployment | Docker Compose: PostgreSQL, migration job, web, worker |

The queue choice is intentional. A Redis/BullMQ deployment adds a second stateful service, backup procedure and failure mode without improving correctness for the 30-second minimum interval. The queue interface is isolated in `src/lib/queue.ts`; a Redis driver can be added behind the same API if throughput demands it.

## Status

Verified in this repository with:

- 36 passing automated tests
- successful production build
- live HTTP, DNS, TCP, SSL, domain, ping and heartbeat checks
- incident open, dedupe, acknowledgement and recovery flows
- SSRF blocking without false Down status
- maintenance suppression
- CSV/XLSX/PDF exports
- scoped API-key authentication
- 1,000-monitor load test (see [Testing](docs/TESTING.md) for measured results and caveats)

## License

MIT. Add your own license file if you distribute the project.
