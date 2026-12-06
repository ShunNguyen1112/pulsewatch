# API reference

Base URL: `APP_URL` (for example `https://status.example.com`).

Two authentication modes are supported:

| Mode | Header | Scope |
| --- | --- | --- |
| Browser session | Auth.js HttpOnly cookie | Full UI permissions, CSRF Origin required on mutations |
| API key | `Authorization: Bearer pw_live_…` | Workspace-scoped `read` or `write` scope, no CSRF |

Create keys in **Settings → API keys**. The raw key is shown once. Keys are stored as SHA-256 hashes and can be revoked.

All responses are JSON unless exporting CSV/XLSX/PDF. Timestamps are ISO-8601 UTC. Errors:

```json
{
  "error": "Human-readable message",
  "code": "machine_readable_code",
  "details": [{ "path": "target", "message": "Enter a valid absolute URL" }]
}
```

Common status codes: `400` invalid input, `401` unauthenticated, `403` permission/CSRF/SSRF, `404` not found in this workspace, `409` conflict, `422` Zod validation, `429` rate limited with `Retry-After`, `500` internal, `502` alert provider failure.

## Public v1 API

Requires an API key. `read` permissions are enforced for GET, `write` for POST.

### List monitors

```bash
curl -H "Authorization: Bearer $PULSEWATCH_KEY" \
  "$APP_URL/api/v1/monitors"
```

```json
{
  "data": [
    {
      "id": "…",
      "name": "Production API",
      "type": "http",
      "target": "https://api.example.com/health",
      "intervalSeconds": 60,
      "status": "up",
      "lastCheckedAt": "2026-12-04T04:51:46.655Z",
      "lastResponseTimeMs": 180,
      "sslExpiresAt": null,
      "domainExpiresAt": null,
      "createdAt": "…",
      "updatedAt": "…"
    }
  ],
  "meta": { "total": 1, "workspaceId": "…" }
}
```

### Create monitor

```bash
curl -X POST -H "Authorization: Bearer $PULSEWATCH_KEY" \
  -H "Content-Type: application/json" \
  -d '{"name":"Docs","type":"http","target":"https://example.com","intervalSeconds":60}' \
  "$APP_URL/api/v1/monitors"
```

Body follows `monitorInputSchema` (`src/lib/validation.ts`). Required: `name`, `type`, `target`, `intervalSeconds`. Optional: method, timeout, expected codes, headers, auth, tags, thresholds, type-specific `config`.

### Get monitor

`GET /api/v1/monitors/{id}` returns the monitor plus the 20 latest checks and 10 latest incidents.

### List incidents

```bash
curl -H "Authorization: Bearer $PULSEWATCH_KEY" \
  "$APP_URL/api/v1/incidents?status=open&page=1&pageSize=25"
```

## Internal API

All routes are scoped to the active workspace cookie and RBAC. Mutations require same-origin (CSRF) except API-key requests.

### Sessions and workspaces

| Method | Path | Permission |
| --- | --- | --- |
| GET/POST | `/api/auth/[...nextauth]` | Auth.js |
| POST | `/api/auth/register` | Public (rate limited) |
| GET | `/api/me` | Session |
| GET | `/api/workspaces` | Session |
| POST | `/api/workspaces` | Session, 5/hour/IP |
| POST | `/api/workspaces/switch` | Session membership |

### Monitors

| Method | Path | Permission |
| --- | --- | --- |
| GET, POST | `/api/monitors` | read, create |
| GET, PATCH, DELETE | `/api/monitors/{id}` | read, update, delete |
| POST | `/api/monitors/{id}/check` | check, 12/min |
| POST | `/api/monitors/{id}/state` | update; `{action:"pause"|"resume"}` |
| GET | `/api/monitors/{id}/checks` | read; page/pageSize/status/from/to/format=csv |
| GET | `/api/monitors/{id}/stats` | read; period=24h,7d,30d,90d,day,week,month,prev_month,quarter,year,custom |
| GET, POST | `/api/monitor-groups` | read, update |
| PATCH, DELETE | `/api/monitor-groups/{id}` | update |

### Incidents

| Method | Path | Permission |
| --- | --- | --- |
| GET | `/api/incidents` | read; status/severity/rootCause/from/to/q/format=csv |
| GET, PATCH | `/api/incidents/{id}` | read, update |
| GET | `/api/incidents/{id}/export` | read; CSV timeline |

PATCH body is a discriminated union on `action`:

```json
{ "action": "acknowledge" }
{ "action": "assign", "userId": "uuid-or-null" }
{ "action": "severity", "severity": "p1" }
{ "action": "root_cause", "rootCause": "dns_issue", "downtimeClassification": "external" }
{ "action": "note", "body": "Investigating…", "isInternal": true }
{ "action": "resolve", "resolutionNotes": "…", "rootCause": "unknown", "downtimeClassification": "unknown" }
{ "action": "public_update", "title": "Degraded API", "body": "We are monitoring…", "status": "monitoring", "statusPageId": "uuid" }
```

Downtime classification changes and resolves are audited with before/after state.

### Alerting

| Method | Path | Permission |
| --- | --- | --- |
| GET, POST | `/api/alert-channels` | read, manage |
| PATCH, DELETE | `/api/alert-channels/{id}` | manage |
| POST | `/api/alert-channels/{id}/test` | manage; returns 502 on provider failure |
| GET, POST | `/api/alert-rules` | read, manage |
| PATCH, DELETE | `/api/alert-rules/{id}` | manage |
| GET | `/api/notifications` | read |
| GET, POST | `/api/notifications/inapp` | read |

Channel configs are encrypted. GET responses mask `botToken`, `secret` and `password`; sending a masked value back preserves the stored secret. Email config supports `provider: "resend" | "smtp"`, optional `from`, and `recipients`. The Resend API key is a workspace secret configured at `/api/settings/email` (Settings -> Email delivery), never stored in the channel or returned by the API.

### Maintenance

| Method | Path | Permission |
| --- | --- | --- |
| GET, POST | `/api/maintenance` | read, manage |
| GET, PATCH, DELETE | `/api/maintenance/{id}` | read, manage |

Dates are ISO-8601 with offset. `rrule` supports `FREQ=DAILY` and `FREQ=WEEKLY`.

### Status pages

| Method | Path | Permission |
| --- | --- | --- |
| GET, POST | `/api/status-pages` | read, manage |
| GET, PATCH, DELETE | `/api/status-pages/{id}` | read, manage |
| POST | `/api/status/{slug}/unlock` | Public, 8/5min |
| GET | `/status/{slug}` | Public/private status page |

### SLA and reports

| Method | Path | Permission |
| --- | --- | --- |
| GET, POST | `/api/sla-policies` | read, manage |
| PATCH, DELETE | `/api/sla-policies/{id}` | manage |
| GET | `/api/reports` | read |
| GET | `/api/reports/export` | read; `format=csv|xlsx|pdf` |

### People and settings

| Method | Path | Permission |
| --- | --- | --- |
| GET | `/api/members` | members:read |
| PATCH, DELETE | `/api/members/{userId}` | members:update/remove |
| GET, POST | `/api/invites` | members:read/invite |
| DELETE | `/api/invites/{id}` | members:invite |
| POST | `/api/invites/accept` | Session, email must match |
| GET, POST, DELETE | `/api/api-keys` | api_keys:manage |
| GET | `/api/settings/workspace` | workspace:read |
| PATCH | `/api/settings/workspace` | workspace:update |
| POST | `/api/monitors/bulk-timeout` | monitors:update; body `{ "timeoutMs": 30000 }`; applies to every non-deleted monitor in the workspace |
| GET | `/api/settings/email` | workspace:update; returns `configured`, `keyLast4`, `fromEmail`; never the key |
| PATCH | `/api/settings/email` | workspace:update; set `resendApiKey`, `resendFromEmail`, or `clearApiKey: true` |
| PATCH, POST | `/api/settings/profile` | Session (profile/password) |
| GET | `/api/activity` | audit:read |

### Heartbeat and health

```bash
# Heartbeat capability URL (no session). GET or POST.
curl -X POST "$APP_URL/api/heartbeat/hb_…"
# 202 { "ok": true, "receivedAt": "…" }
```

Heartbeat tokens are secrets. Missing heartbeats create a Down state after `heartbeatIntervalSeconds + heartbeatGraceSeconds`; monitor checks continue independently.

`GET /api/health` is public and returns database, worker, queue and response-time status. If the database is unavailable it returns `503`.

## Alert webhook contract

Generic webhooks receive:

```json
{
  "event": "monitor_down",
  "title": "Monitor is down · Production API",
  "message": "Monitor: Production API\nTarget: https://…\nStatus: down",
  "workspace": { "id": "…", "name": "Acme" },
  "monitor": { "id": "…", "name": "Production API", "type": "http", "target": "https://…", "status": "down" },
  "incident": {
    "id": "…", "number": 42, "status": "open", "severity": "p2",
    "startedAt": "…", "detectedAt": "…", "resolvedAt": null
  },
  "timestamp": "2026-12-04T…Z"
}
```

If a signing secret is configured:

```
X-PulseWatch-Signature: sha256=<HMAC_SHA256(secret, raw_body)>
X-PulseWatch-Event: monitor_down
```

Verify the raw body before parsing, compare with a constant-time function, and reject stale timestamps at your endpoint.

## Rate limits

| Surface | Limit |
| --- | --- |
| API per IP | 600/min |
| Login per IP / per email | 20 / 10 per 5 min |
| Registration per IP | 8/hour |
| Manual check per monitor/workspace | 12/min |
| Heartbeat per token/IP | 120/min |
| Status page unlock | 8 per 5 min |

Rate limits are PostgreSQL-backed and shared across web replicas.
