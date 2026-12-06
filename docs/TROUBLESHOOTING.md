# Troubleshooting

## Worker shows offline

Symptoms: dashboard amber banner, `/api/health` has zero workers, checks stop.

1. `docker compose logs -f worker` or `npm run worker`.
2. Check `DATABASE_URL` resolves from the worker container.
3. Check `worker_heartbeats`: rows should update every 10 seconds.
4. Verify the queue has no permanently failed jobs: `GET /api/health` → `queue.failed`.
5. Restart the worker. Jobs with expired leases return to `queued` automatically.
6. If the worker exits immediately, run `npm run db:migrate` and retry; a missing column is the most common startup failure.

The worker logs a JSON line per job with duration and result. A repeated `ECONNREFUSED` from PostgreSQL means the database is not reachable; this is an engine failure and does not mark targets Down.

## DNS monitors report `queryA ECONNREFUSED`

Some container/host environments block direct UDP DNS from Node's c-ares resolver. PulseWatch falls back to DNS-over-HTTPS (Cloudflare then Google) for `A/AAAA/CNAME/MX/TXT/NS` when the system resolver returns `ECONNREFUSED`, `ETIMEOUT`, `ESERVFAIL`, `ECONNRESET` or `EAI_AGAIN`.

- Check `metadata.resolver` in the check history; `doh` means fallback was used.
- If both system DNS and DoH are unavailable, the check is stored as `engine_error` (`unknown`) and does not mark the target Down.
- Corporate DNS policies may block DoH; allow `cloudflare-dns.com` and `dns.google` or fix UDP DNS.

## `portal does not exist` or transient 500s in local PGlite

PGlite's socket multiplexer serializes multiple connections and can lag on read-after-write. This is a development-only limitation. Retry the request, or use a real PostgreSQL instance for reliable multi-process work and load tests. Do not use PGlite in production.

A PostgreSQL 17 `pg_dump` against PGlite 19 can leave the shared session with an empty `search_path` before aborting with a version mismatch. If all tables suddenly appear missing, run:

```sql
SET search_path TO public;
ALTER DATABASE postgres SET search_path TO public, pg_catalog;
```

Then reload the health endpoint. Do not use `pg_dump` against PGlite; back up production PostgreSQL only.

## Site is up in UptimeRobot but PulseWatch opened a DNS incident

Check the incident's **Error type**. If it is `dns` and the incident auto-resolved after a short time, the monitor's resolver failed to resolve the hostname at that moment; the HTTP site itself was probably reachable.

Why UptimeRobot may not show it:

- UptimeRobot is checking every 30 minutes (as configured); a 1-2 minute DNS/resolver blip can fall between two checks.
- The two services resolve from different networks/resolvers. A resolver-specific failure can affect one and not the other.
- PulseWatch checks more frequently, so it sees shorter outages.

PulseWatch retries DNS resolution three times before classifying a failure. A true NXDOMAIN (`ENOTFOUND`) is a target DNS failure and opens an incident; transient resolver errors (`EAI_AGAIN`, `EAI_FAIL`, `ESERVFAIL`, timeouts) are treated as engine errors and do not open an incident.

To reduce alert noise further, raise the failure threshold (for example 2-3), and keep the check interval aligned with UptimeRobot if you want the same sensitivity. Raising the interval makes short DNS blips less likely to be sampled, but also makes real outages slower to detect.

## Timeout incidents differ from UptimeRobot

PulseWatch checks every 5 minutes by default for the BOO set; UptimeRobot may be set to 30 minutes. A 5-minute timeout window can therefore be invisible to UptimeRobot.

HTTP checks retry once after 500 ms on a timeout/connection reset. Only a second failure is recorded as Down. The default timeout for new monitors is 20 seconds; the BOO bootstrap script uses 30 seconds. If a timeout incident is caused by the worker's network path, increasing the timeout and using a worker in another network/location will reduce false positives.

## Email alerts fail

### Resend

- Open **Settings -> Email delivery** and enter the Resend API key for the **current workspace**. Keys are per-workspace and encrypted at rest.
- The From address/domain must be verified in Resend; otherwise Resend returns a 403/422.
- Check the email channel's **Delivery provider** is `Resend API`, and that **Recipients** contains a valid address.
- Use **Alert Channels -> Email -> Test**. The response and `notification_logs.error` contain the Resend status/message.
- If the error says the key is not configured, the current workspace has no key (another workspace's key is never used).
- The key is never returned by the API or stored in channel config.

### SMTP

Set `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`, then recreate web and worker. Use **Alert Channels → Email → Test**. Check `notification_logs` for the provider error.

Common causes: port 465 requires `SMTP_SECURE=true`; port 587 usually uses STARTTLS with `SMTP_SECURE=false`; many providers require an app password; the From address must be allowed by the provider.

### Neither configured

The error is `Neither Resend nor SMTP is configured on this deployment`. Set one provider; other alert channel types continue to work.

## Alerts are duplicated

PulseWatch inserts a unique notification log before delivery. If duplicates still appear:

- Check whether multiple alert rules target the same channel. Each matching rule delivers once by design.
- Check repeat interval and escalation configuration.
- Inspect `notification_logs.dedupe_key`; duplicate keys are impossible.
- Ensure you are not running two copies of the same old web build with a different database.

## Incident opened for a target that is actually up

1. Check the check history: expected status codes, keyword, timeout, auth headers.
2. Look for `is_engine_error=true`. Engine errors do **not** count toward failures; if a target shows Down, the checks were classified as target failures.
3. A slow response above `responseTimeThresholdMs` becomes Degraded, not Down.
4. A monitor inside maintenance should be Maintenance, not Down. Verify the window dates/timezone and affected monitor list.
5. Confirm DNS resolution, redirects and TLS chain manually from the worker host.

## Monitor stays Down after recovery

Recovery requires `recoveryThreshold` consecutive successes. Run manual checks or wait. If the monitor is paused, checks do not run. If a user manually resolved the incident while the monitor was still Down, a new incident is not automatically reopened until a fresh failure cycle.

## Duplicate jobs / missed checks

- Jobs have a unique `dedupe_key`; inspect `jobs` for duplicates.
- Scheduler moves `next_check_at` and inserts the job in one transaction, so a crash cannot lose a scheduling tick.
- If the database is down during a tick, the scheduler logs the error and retries on the next loop.
- A stale `running` job is returned to the queue after its lease expires.
- `worker_heartbeats` and `queue` metrics are visible in Settings → System health.

## Timezone or report boundaries look wrong

- All timestamps are stored UTC.
- The workspace timezone controls display and default report labels.
- SLA monthly/quarterly/yearly boundaries are evaluated in UTC.
- Custom report ranges accept ISO-8601 values with an offset.
- Maintenance recurrence uses the initial occurrence's UTC clock time (documented limitation for DST).

## Public status page returns 404

- The page must be `isPublished` for non-members.
- Private pages require a signed-in workspace member or the password.
- Confirm the slug exactly (`/status/<slug>`).
- Draft previews require login as a workspace member.

## Custom domain shows the dashboard or assets break

Use the Nginx custom-domain configuration in [DEPLOYMENT.md](DEPLOYMENT.md). The root path must proxy to `/status/<slug>`, while `/_next/`, `/api/`, and `/icon.svg` proxy to the Next.js root. Do not point the entire hostname at the dashboard.

## Migration fails

- Check `DATABASE_URL`.
- Ensure the database user owns/may create schemas.
- Check `SELECT * FROM drizzle.__drizzle_migrations` if the journal is out of sync.
- Never edit applied migration files. Create a new migration.
- Restore from backup if a destructive migration was partially applied; Drizzle migrations run in a transaction where supported.

## Backup/restore issues

- `pg_dump` must match or be newer than the server major version. The Docker image installs `postgresql-client` compatible with PostgreSQL 17.
- Custom-format dumps are not SQL text; use `pg_restore`, not `psql`.
- Restore requires `--clean --if-exists` when objects already exist.
- Stop web/worker before restoring.
- Keep `APP_ENCRYPTION_KEY`: a database restore without it cannot decrypt alert credentials.

## Load test reports high latency

The included load test can run against PGlite, which serializes all database traffic. That is not representative of production PostgreSQL. Use a real PostgreSQL instance and run web/worker on separate CPU. See [TESTING.md](TESTING.md) for measured local results and caveats.

## Where to look

| Symptom | First place |
| --- | --- |
| Worker not checking | `worker_heartbeats`, `/api/health`, worker logs |
| Job stuck | `jobs.status`, `locked_until`, `last_error` |
| Incident mismatch | `monitor_checks`, `monitor_status_history`, `incidents` |
| Alert missing | `notification_logs`, `alert_rules`, `alert_rule_channels` |
| Permission denied | active workspace cookie, `workspace_members.role`, audit log |
| SSRF block | check `error_type=ssrf_blocked` and metadata target |
