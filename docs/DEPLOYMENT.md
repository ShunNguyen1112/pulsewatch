# Deployment guide

This guide targets a single Linux VPS with Docker Compose, then covers scaling and custom status-page domains.

## 1. Recommended topology

```text
Internet
  │ 443
Nginx / Caddy (TLS)
  │ 127.0.0.1:3000
PulseWatch web ──────┐
PulseWatch worker ───┤
PostgreSQL 17 ───────┘ (Docker volume, no public port)

Outbound from worker: 80/443/TCP, DNS 53, ICMP echo
```

### Sizing

| Scale | vCPU | RAM | Disk | Notes |
| --- | --- | --- | --- | --- |
| ≤ 100 monitors @ 60s | 2 | 2 GB | 20 GB | Single VPS |
| ≤ 1,000 monitors @ 60s | 4 | 4–8 GB | 50–100 GB | PostgreSQL on same host; worker concurrency 10–20 |
| 1,000+ / multi-team | 4+ web, 4+ worker, managed DB | 8 GB+ | Managed | Separate DB, multiple web/worker replicas |

At 1,000 monitors × 60-second intervals, expect ~1.4M checks/day and roughly 100–250 MB/day of raw check data depending on row width. With `RETENTION_DAYS=90`, plan tens of GB; aggregates are much smaller.

## 2. DNS and TLS

Create:

- `status.example.com` → web server (dashboard).
- `status.customer.com` → same server (optional custom status page domain).

Use Let's Encrypt with Nginx/Certbot or Caddy's automatic HTTPS. Force HTTPS and HSTS after verifying all subdomains.

## 3. Nginx reverse proxy

Main dashboard/API:

```nginx
server {
    listen 443 ssl http2;
    server_name status.example.com;

    ssl_certificate     /etc/letsencrypt/live/status.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/status.example.com/privkey.pem;

    client_max_body_size 2m;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 75s;
    }
}

server {
    listen 80;
    server_name status.example.com;
    return 301 https://$host$request_uri;
}
```

Set `APP_URL=https://status.example.com` and `AUTH_URL` to the same value. Restart web.

### Custom status page domain

PulseWatch stores a `custom_domain` on the status page and uses the same certificate/HTTP stack. Map the customer hostname at the proxy to the public status path while keeping Next.js assets and APIs working:

```nginx
server {
    listen 443 ssl http2;
    server_name status.customer.com;

    ssl_certificate     /etc/letsencrypt/live/status.customer.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/status.customer.com/privkey.pem;

    location = / {
        proxy_pass http://127.0.0.1:3000/status/your-status-page-slug;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }

    location ^~ /_next/ {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
    }

    location ^~ /api/ {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    location = /icon.svg {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
    }

    location / {
        return 302 /;
    }
}
```

Replace `your-status-page-slug` with the status page slug. The password-unlock cookie is scoped to `/`, so it works on both the path and the custom hostname. If the custom domain should show a path other than `/`, adjust the exact location.

## 4. Environment

Production `.env` (same file used by Compose):

```dotenv
POSTGRES_PASSWORD=…
APP_PORT=3000
APP_URL=https://status.example.com
AUTH_URL=https://status.example.com
AUTH_SECRET=…
APP_ENCRYPTION_KEY=…
RETENTION_DAYS=90
WORKER_CONCURRENCY=20
WORKER_LOCATION=public-1
WORKER_ALLOW_PRIVATE_TARGETS=false
ALERT_EMAIL_TO=ops@example.com
# Resend credentials are configured per workspace in
# Settings -> Email delivery after first login. Do not put them in .env.
# SMTP fallback (optional):
# SMTP_HOST=smtp.example.com
# SMTP_PORT=587
# SMTP_SECURE=false
# SMTP_USER=…
# SMTP_PASSWORD=…
# SMTP_FROM=PulseWatch <alerts@example.com>
```

Restrict `.env` to root/deploy user: `chmod 600 .env`.

## 5. Start and verify

```bash
docker compose up -d --build
docker compose ps
curl -fsS https://status.example.com/api/health | jq
```

The health response includes database status, worker heartbeats and queue depth. If workers are zero, the UI shows an offline banner and does not imply fresh checks.

Send a test alert through each channel. A production deployment is not complete until each channel is tested.

## 6. Backups

`./backups` is mounted into web/worker containers. Schedule a daily backup on the host:

```cron
15 2 * * * cd /opt/pulsewatch && docker compose exec -T web npm run backup >> /var/log/pulsewatch-backup.log 2>&1
```

Copy backups to off-site object storage. Test a restore quarterly on a disposable database. See [BACKUP_RESTORE.md](BACKUP_RESTORE.md).

## 7. Upgrades

```bash
cd /opt/pulsewatch
docker compose exec -T web npm run backup
git pull
docker compose build
docker compose run --rm migrate
docker compose up -d
curl -fsS https://status.example.com/api/health
```

For a web rolling upgrade, run at least two web replicas behind the proxy and recreate one at a time. Workers can be replaced one at a time; jobs have leases and are recovered automatically.

### Rollback

Code rollback is possible by checking out the previous tag and rebuilding. Database rollback should use the pre-upgrade backup; Drizzle migrations are forward-only. Never restore a backup over the live database without stopping web and worker first.

## 8. Scaling workers

```bash
docker compose up -d --scale worker=3
```

Each replica gets a unique worker ID and heartbeats. The scheduler and queue use `SKIP LOCKED`, so work is distributed. Set `WORKER_CONCURRENCY` per worker according to CPU/network.

### Worker locations and private targets

- Set `WORKER_LOCATION=eu-west-1` (or any label) per worker; every check records its actual location.
- A worker with `WORKER_ALLOW_PRIVATE_TARGETS=true` may check private targets if the monitor also sets **Allow private network targets**.
- Run private workers inside the private network, with database access only to PostgreSQL. Do not expose the database publicly.
- Per-monitor multi-location fan-out/consensus is not implemented; a monitor is checked by whichever worker claims the job. Use separate monitors or deployments if you need concurrent regional checks.

## 9. Monitoring PulseWatch itself

- Point an external uptime service (or a second PulseWatch instance) at `https://status.example.com/api/health`.
- Alert when `/api/health` reports `degraded`/`unhealthy`, zero healthy workers, or increasing `queue.failed`.
- Keep Docker json-file log rotation at 10 MB × 3 (configured in Compose).
- Watch PostgreSQL disk usage and slow queries as `monitor_checks` grows.

## 10. Security hardening

- Firewall: allow only 22 (restricted IPs), 80, 443. Do not publish 5432.
- Run Docker as a non-root deploy user; containers run as `node`, not root.
- Use strong unique secrets; store them in a secret manager.
- Enable automatic security updates and Docker image rebuilds.
- Set `RETENTION_DAYS` to the minimum needed; back up before reducing.
- Never enable `WORKER_ALLOW_PRIVATE_TARGETS` on a publicly reachable worker.
- Restrict Nginx request body size and rate-limit login paths if exposed to the internet.
- Monitor failed login attempts and alert delivery failures.
- Rotate `AUTH_SECRET` only with a planned sign-out of all sessions; rotate `APP_ENCRYPTION_KEY` with a re-encryption migration.
- Keep `APP_URL` exact; CSRF checks compare the browser Origin.
