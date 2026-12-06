# Backup and restore

PulseWatch uses PostgreSQL's custom-format dump. It captures schema, enums, indexes, data, sequences and migration history.

> **Local PGlite note:** the development database in this workspace runs PostgreSQL 19-compatible PGlite. A PostgreSQL 17 `pg_dump` refuses a newer server ("server version mismatch"). Use production PostgreSQL 17 with the matching `postgresql-client-17` in the Docker image for backup tests; PGlite is not a production backup target.

## What to back up

1. **PostgreSQL** — all application state.
2. **`.env` / `APP_ENCRYPTION_KEY`** — without the encryption key, encrypted alert credentials and monitor auth headers cannot be decrypted. Store it separately from the database backup.
3. **Uploaded/branding assets** — this build stores logo URLs rather than uploading images, so no file volume is required.
4. **Backups directory** — copy dumps off-host.

## Docker Compose

The `web`/`worker` image includes `pg_dump` and `pg_restore`, and `./backups` is mounted at `/app/backups`.

### Create a backup

```bash
docker compose exec -T web npm run backup
```

Output:

```text
Backing up database to /app/backups/pulsewatch-2026-12-04T05-00-00-000Z.dump
✓ Backup complete (0.42 MB)
SHA-256: …
```

Files are custom-format dumps plus `.sha256` checksums. `BACKUP_RETENTION_DAYS` (default 14) prunes old dumps.

### Verify a backup

```bash
docker compose exec -T web sh -c 'cd /app/backups && sha256sum -c *.sha256'
docker compose exec -T db pg_restore --list /dev/stdin < backups/pulsewatch-….dump | head
```

### Restore

Restore is destructive. Stop web and worker first:

```bash
docker compose stop web worker
docker compose exec -T web npm run restore -- /app/backups/pulsewatch-….dump --yes
docker compose start web worker
curl -fsS http://localhost:3000/api/health
```

The restore uses `pg_restore --clean --if-exists --single-transaction --no-owner`.

If the database connection itself is broken, restore from the `db` container instead:

```bash
docker compose stop web worker
cat backups/pulsewatch-….dump | docker compose exec -T db \
  pg_restore --clean --if-exists --no-owner -U pulsewatch -d pulsewatch
docker compose start web worker
```

### Restore to a new environment

```bash
# New DB container is running, schema may be empty.
cat pulsewatch-….dump | docker compose exec -T db \
  pg_restore --no-owner -U pulsewatch -d pulsewatch
docker compose run --rm migrate
```

Restoring over a database that already has objects requires `--clean --if-exists`.

## Manual / bare-metal PostgreSQL

```bash
pg_dump --format=custom --no-owner --no-privileges \
  --file "pulsewatch-$(date -u +%Y%m%dT%H%M%SZ).dump" "$DATABASE_URL"
sha256sum pulsewatch-*.dump > pulsewatch-*.dump.sha256

pg_restore --clean --if-exists --no-owner --single-transaction \
  --dbname "$DATABASE_URL" pulsewatch-….dump
```

## Scheduled backups

Host cron:

```cron
15 2 * * * cd /opt/pulsewatch && docker compose exec -T web npm run backup >> /var/log/pulsewatch-backup.log 2>&1
```

Off-site copy example:

```bash
rclone copy /opt/pulsewatch/backups remote:pulsewatch-backups --include "*.dump*"
```

## Recovery testing

At least quarterly:

1. Create a disposable PostgreSQL database.
2. Restore the latest dump.
3. Run `npm run db:migrate` (should report no pending or already applied).
4. Start a temporary web/worker pointed at the restored database on a different port.
5. Sign in, inspect monitors/incidents, and verify an encrypted alert channel still decrypts.
6. Destroy the disposable environment.

## Reset monitoring history / KPI

Use this when old false incidents or test data are polluting uptime/SLA results. It keeps users, workspaces, monitors, alert channels, status pages and settings, but removes checks, incidents, status history, uptime aggregates, notifications and queued jobs. Monitors are reset to `unknown` and start a fresh history on the next check.

Always back up first and stop the worker to prevent concurrent writes:

```bash
docker compose stop worker
docker compose exec -T web npm run backup
```

Preview (safe):

```bash
docker compose run --rm worker npm run db:reset-history -- --dry-run
```

Reset all workspaces:

```bash
docker compose run --rm -e CONFIRM_RESET=RESET_HISTORY worker npm run db:reset-history
```

Or only one workspace:

```bash
docker compose run --rm -e CONFIRM_RESET=RESET_HISTORY \
  -e RESET_WORKSPACE_SLUG=pulsewatch-operations \
  worker npm run db:reset-history
```

Start the worker again:

```bash
docker compose up -d worker
curl -fsS http://localhost:3000/api/health
```

The reset writes a `history.reset` audit entry with the number of deleted rows. It cannot be undone without the backup.

## Retention and RPO/RTO

- Default backup retention: 14 files.
- Suggested RPO: 24 hours (daily backup); use PostgreSQL WAL archiving for lower RPO.
- RTO depends on database size and restore speed; measure during the quarterly test.
- Raw checks are pruned at `RETENTION_DAYS`; aggregates and incidents remain. Restoring an old dump restores only what existed at backup time.
