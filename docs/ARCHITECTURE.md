# Architecture

PulseWatch is a modular monolith plus an independent worker. The web process serves the dashboard and API; the worker owns all scheduled checks and alert delivery. PostgreSQL is the single source of truth and the job queue.

## 1. Requirements analysis

### Primary actors

- **Owner** — workspace lifecycle, billing-level decisions, all admin actions.
- **Admin** — monitors, members, alert channels, status pages, SLA policies.
- **Operator** — monitors, incidents, maintenance and status page content.
- **Viewer** — read-only access to monitoring data.
- **Monitoring worker** — trusted system actor that performs checks, updates state, opens/resolves incidents and delivers alerts.
- **Public visitor** — reads a published public status page without seeing internal targets, errors or credentials.

### Core business invariants

1. A monitor is never marked **Down** because the monitoring engine itself failed. Engine errors are stored as `unknown` checks and do not increment failure counters.
2. A Down transition requires `failureThreshold` consecutive failed checks. Recovery requires `recoveryThreshold` consecutive successful checks.
3. An incident is opened once per Down episode and resolved once; duplicate alerts for the same event are prevented by durable dedupe keys and unique notification logs.
4. Uptime is time-weighted, not check-count weighted. Time without checks is **no data**, never uptime.
5. Planned maintenance is reported separately. Maintenance may suppress notifications, but checks continue to be recorded.
6. Downtime classification changes only through audited incident actions.
7. Public status pages never expose monitor targets, IP addresses, error messages, headers or credentials.
8. Deleting a monitor is a soft delete; incidents and audit records remain.

## 2. System context

```mermaid
flowchart LR
  Browser[Browser / Mobile] -->|HTTPS| Web[Next.js web]
  Web -->|SQL pool| DB[(PostgreSQL)]
  Web -->|enqueue jobs| DB
  Worker[Worker process] -->|claim jobs| DB
  Worker -->|HTTP / DNS / TCP / TLS / ICMP / RDAP| Targets[Monitored services]
  Worker -->|SMTP / Telegram / Slack / Teams / Discord / webhook| Alerts[Alert destinations]
  Web -->|read status page| DB
  Cron[Cron job / scheduler] -->|heartbeat URL| Web
```

### Processes

| Process | Responsibility | Can scale horizontally |
| --- | --- | --- |
| `web` | UI, REST API, auth, read queries, mutation validation, enqueue manual checks | Yes (stateless) |
| `worker` | Scheduler enqueue loop, job consumers, checks, incident state machine, alerts, aggregation, retention | Yes |
| PostgreSQL | Data, queue, rate limits, worker heartbeats | Vertical / managed HA |

The worker can be scaled with `docker compose up -d --scale worker=3`. Scheduler claims due monitors with `FOR UPDATE SKIP LOCKED`; consumers claim jobs with the same mechanism, so replicas do not duplicate work.

## 3. Data flow

### Monitor check

```mermaid
sequenceDiagram
  participant S as Scheduler loop
  participant DB as PostgreSQL
  participant W as Job consumer
  participant T as Target
  S->>DB: UPDATE due monitors ... RETURNING + INSERT jobs (one transaction)
  W->>DB: claim one job (SKIP LOCKED, lease 180s)
  W->>DB: load monitor + active maintenance
  W->>T: perform safe check
  W->>DB: INSERT monitor_checks
  W->>DB: transaction: lock monitor row, counters, status history, incident
  alt first failure and not maintenance
    W->>DB: enqueue confirmation job (+5s, deduped)
  end
  alt failure threshold reached
    W->>DB: INSERT incident + event
    W->>DB: enqueue alert.notify (deduped)
  end
  W->>DB: complete job / retry with exponential backoff
```

### Failure and recovery

- Success = expected status/keyword/DNS/TCP/TLS result.
- A successful but slow response becomes `degraded` when `responseTimeThresholdMs` is exceeded.
- Failure below the threshold → `degraded`; at threshold → `down` + incident.
- While Down, successful checks increment `consecutiveSuccesses` but status remains Down until the recovery threshold.
- Recovery closes the incident, computes duration and emits one recovery alert.

### Maintenance

A check inside an active maintenance window is stored with status `maintenance`; monitor state becomes `maintenance`, failure counters reset, and no incident is opened. The window's `suppressNotifications` flag suppresses alerts at delivery time as a second line of defense (for incidents that started before maintenance began).

## 4. Scheduling and queue

`monitors.next_check_at` is persisted. The scheduler transaction:

1. Selects up to 250 due monitors with `FOR UPDATE SKIP LOCKED`.
2. Moves `next_check_at` forward by the interval (heartbeat monitors use `min(interval, 60s)`).
3. Inserts `monitor.check` jobs with dedupe key `check:<monitor>:<next_check_at epoch>`.

Job lifecycle:

```
queued -> running -> done
                \-> queued (retry, exponential backoff)
                \-> failed (max attempts)
```

- Unique dedupe key prevents duplicate jobs.
- Lease expiry makes crash recovery automatic.
- Jobs survive web/worker restarts.
- `worker_heartbeats` records worker and scheduler health every 10 seconds.
- Periodic jobs use minute/hour/day dedupe buckets.

Deliberate decision: **PostgreSQL queue instead of Redis + BullMQ**. It removes an entire stateful service, makes monitor rescheduling and job insertion atomic, and is sufficient for the 30-second interval and 1,000-monitor target. The queue API is isolated in `src/lib/queue.ts`.

## 5. Uptime and SLA calculation

Time-weighted calculation (`src/lib/stats.ts`) combines:

1. **Status intervals** — `up`, `degraded`, `down`, `paused`, `maintenance`, `unknown`.
2. **Check coverage** — first check, last check and gaps between checks larger than `max(2.5 × interval, 180s)`.
3. **Clipping** — intervals are clipped to the requested range; missing time is no-data.
4. **Maintenance split** — maintenance seconds are tracked separately and excluded from monitored availability.
5. **Incident classification** — approved exclusions reduce downtime for adjusted SLA, never for actual uptime.

```
monitored = range - noData - paused - unknown - maintenance
available = up + degraded
actualUptime = available / monitored
adjustedUptime = (monitored - (down - excludedDowntime)) / monitored
allowedDowntime = monitored × (1 - target)
remainingBudget = allowedDowntime - adjustedDowntime
```

If `monitored < 300s`, an SLA evaluation is `insufficient_data`; it is excluded from compliance and never coerced to 0% or 100%. Partial coverage is shown as no-data seconds.

MTTR = average duration of incidents resolved in the range. MTTD = average detection delay. MTBF = monitored seconds / incidents.

Daily `uptime_hourly` and `uptime_daily` aggregates feed 30/90-day charts and the monitor list. Raw checks are used only for short ranges (≤72 hours) and direct check history queries. Long-range charts never scan raw logs.

## 6. Security architecture

| Threat | Control |
| --- | --- |
| Credential theft | bcrypt (cost 12), login rate limiting, account lock after repeated failures |
| Session abuse | Auth.js JWT in HttpOnly, SameSite=Lax cookie; user status/role re-read from DB on each request |
| CSRF | Origin check enforced inside `requireApiContext` for every mutating request; Auth.js CSRF token for sign-in |
| SSRF | Block localhost, private, CGNAT, link-local, multicast, reserved and metadata endpoints; validate initial host, every redirect and the actual socket lookup to close DNS rebinding |
| SQL injection | Drizzle parameterized queries and narrow raw SQL with bind parameters |
| XSS | React escaping, no HTML injection of user content, restrictive CSP; public updates rendered as text |
| Secret exposure | AES-256-GCM for alert credentials, monitor headers/auth, with authenticated tamper detection |
| API abuse | Per-IP global rate limit, per-route limits for login, registration, manual checks, heartbeat, password unlock |
| Workspace leakage | Every query is scoped by `workspaceId`; RBAC permission checks in route handlers |
| Webhook spoofing | HMAC-SHA256 signature `X-PulseWatch-Signature` over the exact body |
| Monitoring unsafe targets | Public workers block private ranges; trusted private agents opt in explicitly with `WORKER_ALLOW_PRIVATE_TARGETS=true` |
| Audit tampering | Append-only audit log; classification changes include before/after values |

Security headers are set in `next.config.ts`: CSP, `X-Frame-Options: DENY`, nosniff, strict referrer policy and a restrictive permissions policy.

## 7. Alert delivery

1. Incident state writes enqueue an `alert.notify` job with a unique key.
2. The alert dispatcher loads workspace/monitor/incident context, matching alert rules and channels.
3. Per rule: delay, repeat, escalation and notification schedule are evaluated.
4. A notification log row is inserted with a unique dedupe key before delivery.
5. Failures are recorded with the provider error and surfaced in the UI.
6. Incident reminders scan open incidents and enqueue repeat/escalation jobs.

External failures (SMTP not configured, webhook 500, Telegram API error) are recorded as `failed`; they do not change monitor state.

## 8. Assumptions and deliberate limitations

- **Recurring maintenance** supports DAILY and WEEKLY patterns with the initial occurrence's UTC clock time. The timezone is stored and used for display. DST shifts for recurrence are not recalculated.
- **Multi-location monitoring** is supported at the worker level: multiple workers can run with distinct `WORKER_LOCATION` labels, and checks record their actual location. Per-monitor fan-out to multiple locations with cross-location consensus is not implemented in this version. Private agents are trusted worker deployments with database access.
- **Public API** focuses on monitors and incidents; dashboard mutations stay in the authenticated internal API.
- **Custom domains** are stored on the status page and supported through a reverse-proxy rewrite (see Deployment); the app does not terminate TLS or issue certificates.
- **PGlite** is used only for local development in this workspace. Production uses PostgreSQL 17.
- **Retention** prunes raw checks only. Aggregates and incident history are retained.
- **Multi-region active-active database** is out of scope; PostgreSQL is a single logical primary.

## 9. Implementation phases

| Phase | Scope | Status |
| --- | --- | --- |
| 1 — MVP | Auth, overview, HTTP checks, worker, monitor detail, incidents, email/webhook alerts, uptime reports | Complete |
| 2 — Advanced | API/ping/TCP/DNS/keyword, SSL/domain, maintenance, advanced alerts, SLA/KPI, Telegram/Teams | Complete |
| 3 — Expansion | Status pages, heartbeat, worker locations/private agent, workspaces/team, advanced analytics, public API | Complete except per-monitor multi-location consensus |

## 10. Scaling path

1. Run web and worker on separate hosts; point both at managed PostgreSQL.
2. Add worker replicas; the queue already supports concurrent consumers.
3. Put a reverse proxy / load balancer in front of web.
4. Partition or archive `monitor_checks` by month when raw volume grows; daily aggregates remain the chart source.
5. Move alert delivery to a dedicated worker pool by setting `WORKER_CONCURRENCY` and adding job-type routing if needed.
