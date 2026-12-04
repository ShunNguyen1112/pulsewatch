# Database design

- PostgreSQL 15+ (production image uses 17).
- UUID primary keys for domain entities; `jobs.number` style sequences only for human incident numbers.
- All timestamps are `timestamptz`, stored in UTC. UI formatting uses the user/workspace timezone.
- Drizzle ORM schema: `src/db/schema.ts`.
- Migrations: `drizzle/*.sql`, applied by `scripts/migrate.ts` or the Compose `migrate` service.

## Entity relationships

```mermaid
erDiagram
  users ||--o{ workspace_members : belongs
  workspaces ||--o{ workspace_members : has
  workspaces ||--o{ monitors : owns
  workspaces ||--o{ incidents : owns
  workspaces ||--o{ alert_channels : owns
  workspaces ||--o{ alert_rules : owns
  workspaces ||--o{ maintenance_windows : owns
  workspaces ||--o{ status_pages : owns
  workspaces ||--o{ sla_policies : owns
  workspaces ||--o{ api_keys : owns
  workspaces ||--o{ audit_logs : records
  workspaces ||--o{ workspace_invites : invites
  monitor_groups ||--o{ monitors : groups
  monitors ||--o{ monitor_checks : records
  monitors ||--o{ monitor_status_history : transitions
  monitors ||--o{ monitor_tags : tagged
  monitors ||--o{ incidents : produces
  monitors ||--o{ uptime_hourly : aggregates
  monitors ||--o{ uptime_daily : aggregates
  incidents ||--o{ incident_events : timeline
  incidents ||--o{ incident_notes : notes
  incidents ||--o{ status_page_incidents : public_updates
  alert_rules ||--o{ alert_rule_channels : routes
  alert_channels ||--o{ alert_rule_channels : receives
  maintenance_windows ||--o{ maintenance_window_monitors : affects
  status_pages ||--o{ status_page_monitors : displays
  status_pages ||--o{ status_page_incidents : publishes
  sla_policies }o--|| monitors : targets
  sla_policies }o--o| monitor_groups : targets
```

## Tables

### Identity and tenancy

| Table | Purpose | Key indexes |
| --- | --- | --- |
| `users` | Account, bcrypt hash, timezone, preferences, lockout state | unique lower(email) |
| `workspaces` | Tenant boundary, timezone, branding, retention/private-target settings | unique slug |
| `workspace_members` | User ↔ workspace role (`owner/admin/operator/viewer`) | unique (workspace,user), user idx |
| `workspace_invites` | Hashed invitation token, role, expiry | unique token hash, workspace/status, lower(email) |

### Monitors and checks

| Table | Purpose | Key indexes |
| --- | --- | --- |
| `monitor_groups` | Named service groups | unique (workspace,name) |
| `monitors` | Configuration, current state, counters, heartbeat token, SSL/domain expiry, soft delete | workspace, due partial index, status, group, type, last checked, unique heartbeat token |
| `monitor_tags` | Free-form tags | unique (monitor,tag), tag |
| `monitor_checks` | Every check result: status, latency, HTTP code, error type/message, engine error, location, kind | (monitor,checked_at desc), (workspace,checked_at), checked_at, status, engine error |
| `monitor_status_history` | Open/closed status intervals used for time-weighted uptime | (monitor,started_at desc), open interval partial index |

`monitors` soft delete (`deleted_at`) preserves incidents and audit history. Check writes are append-only. `first_failure_at` and `last_failure_at` support accurate incident start times.

### Incidents

| Table | Purpose | Key indexes |
| --- | --- | --- |
| `incidents` | Lifecycle, severity, timestamps, duration, error type, root cause, downtime classification, assignee, escalation | workspace/started, workspace/status, monitor/started, severity, unique number |
| `incident_events` | Immutable timeline; public flag for customer-safe updates | incident/created |
| `incident_notes` | Internal investigation notes | incident/created |

Incident `number` is a sequence for display (`INC-123`). The primary key remains UUID.

### Alerting

| Table | Purpose |
| --- | --- |
| `alert_channels` | Type, encrypted config, active flag, last test/error |
| `alert_rules` | Scope, events, delay, repeat interval, escalation JSON, schedule JSON |
| `alert_rule_channels` | Rule ↔ channel mapping |
| `notification_logs` | Delivery attempt, status (`pending/sent/failed/suppressed`), error, dedupe key |
| `in_app_notifications` | Bell-menu notifications |

### Maintenance and public communication

| Table | Purpose |
| --- | --- |
| `maintenance_windows` | Once/recurring, start/end, timezone, RRULE, suppression |
| `maintenance_window_monitors` | Affected monitors |
| `status_pages` | Slug, visibility, published state, branding, custom domain, password hash |
| `status_page_monitors` | Selected monitors, display/group names, sort |
| `status_page_incidents` | Public incident updates |

### SLA and aggregates

| Table | Purpose |
| --- | --- |
| `sla_policies` | Target %, period, monitor/group scope, excluded downtime classes |
| `uptime_hourly` | Hourly rollup used for response charts |
| `uptime_daily` | Daily rollup used for 30/90-day uptime and downtime charts |

### Platform operations

| Table | Purpose |
| --- | --- |
| `audit_logs` | Actor, action, entity, before/after JSON, IP, UA |
| `worker_heartbeats` | Worker/scheduler liveness, jobs processed, version |
| `jobs` | Durable queue: type, payload, status, priority, lease, attempts, dedupe |
| `api_keys` | SHA-256 hashed key, prefix, scopes, expiry, revocation |
| `rate_limits` | Fixed-window counters across web replicas |

## Queue indexes and constraints

```sql
CREATE UNIQUE INDEX jobs_dedupe_uq ON jobs (dedupe_key);
CREATE INDEX jobs_claim_idx ON jobs (status, run_at, priority DESC);
```

The unique dedupe index is the core duplicate-prevention mechanism. A job is inserted with `ON CONFLICT (dedupe_key) DO NOTHING`.

## Uptime aggregate semantics

- `uptime_hourly` is regenerated for the last 3 days every 5 minutes.
- `uptime_daily` is regenerated similarly and includes `monitored_seconds` excluding maintenance.
- Raw checks older than `RETENTION_DAYS` are pruned by the `retention.cleanup` job.
- Daily/hourly aggregates and incidents are not pruned by that job.
- Long-term charts read aggregates only; short ranges (≤72h) read raw checks.

## Retention policy

| Data | Default retention |
| --- | --- |
| Raw `monitor_checks` | 90 days (`RETENTION_DAYS`) |
| Hourly/daily aggregates | Indefinite (small) |
| Status history | Indefinite (needed for 90-day bars and reports) |
| Incidents, events, notes | Indefinite |
| Audit logs | Indefinite |
| Completed/failed jobs | 7 days |
| Rate limit rows | 1 hour after expiry |
| Backups | 14 files/days (`BACKUP_RETENTION_DAYS`) |

Export long-term reports before changing retention. Backup before pruning.

## Migrations

```bash
npm run db:generate     # generate SQL after schema edits
npm run db:migrate      # apply pending migrations
```

The migration runner records applied migrations in `drizzle.__drizzle_migrations`.

Never edit an applied migration. Create a new migration. For destructive changes, take a backup first.

## Backup / restore

See [BACKUP_RESTORE.md](BACKUP_RESTORE.md). Custom-format `pg_dump` captures schema, data, enums, indexes and sequences. Restore uses `pg_restore --clean --if-exists --single-transaction`.
