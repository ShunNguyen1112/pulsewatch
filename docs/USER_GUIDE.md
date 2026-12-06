# User guide

## Signing in and workspaces

Create an account at `/register`. The first user becomes the Owner of a new workspace. Use the workspace switcher in the top-left to move between workspaces; all monitors, incidents and settings are isolated per workspace.

Invite teammates from **Settings → Members**. Choose Admin, Operator or Viewer. Invitations expire after 7 days and can be revoked. If SMTP is configured the invitation is emailed; otherwise copy the one-time link shown after creation.

### Two users with separate URL sets and reports

The isolation boundary is the **workspace**, not the browser session:

- Every new account created at `/register` gets its own workspace and becomes its Owner. That user sees only the monitors, checks, incidents, reports, alerts, status pages, maintenance and API keys belonging to that workspace.
- If two people want separate URL lists and separate reports, each should register their own account (or the owner creates a second workspace and invites the other person there). Do **not** invite them into the same workspace.
- If two users are members of the **same** workspace, sharing is intentional: both see the same monitors and reports, subject to their role. This is the right mode for one operations team.
- A user may belong to several workspaces. The top-left workspace switcher changes the active workspace; every API request is filtered by that workspace, so reports and exports cannot mix data.
- Accessing another workspace's object by UUID returns 404, even when the user is signed in to a different workspace.

To create a second isolated workspace from the current login: click the workspace name in the top-left → **Create workspace**. To add another human without sharing data, have them register independently instead of using **Settings → Members**.

## Creating a monitor

**Monitors → New monitor.**

Supported types:

| Type | Checks |
| --- | --- |
| HTTP/HTTPS | Status code and latency |
| API | Status code, methods, headers, body, auth |
| Keyword | Response body contains a string |
| Ping | ICMP reachability from the worker |
| TCP | TCP port connection |
| DNS | A/AAAA/CNAME/MX/TXT/NS resolution and optional expected value |
| SSL | TLS handshake, trust chain and certificate expiry |
| Domain | Registration expiry through RDAP |
| Heartbeat | Expected periodic call to a unique URL (cron jobs) |

Recommended defaults:

- Interval 60s for production endpoints, 5–60 minutes for certificates and domains.
- Timeout 20–30s is recommended for public websites; HTTP checks retry once on a timeout/connection reset before reporting Down. Use 10s only for very stable internal endpoints.
- Use **Monitors → Bulk timeout** to apply one timeout to every monitor in the workspace without editing each monitor.
- Failure threshold 2–3; recovery threshold 2.
- Slow threshold optional (e.g. 1,500 ms). Slow but successful checks become **Degraded**.
- Tags like `production`, `payments`; groups for alert/SLA scoping.

### HTTP auth and headers

Basic/Bearer auth and custom headers are encrypted at rest. Do not put credentials in the URL; validation rejects it. Values are only decrypted inside the worker and for authorized users editing the monitor.

HTTP/API/keyword monitors verify the TLS certificate by default. In **Advanced request options**, **Verify TLS certificate** can be disabled for a site that serves valid HTTP content on an expired or invalid certificate. Track certificate expiry separately with an **SSL** monitor.

### Heartbeat monitors

After saving, copy the generated URL (also shown on the monitor detail page). Call it with GET or POST from your cron job at least every heartbeat interval. Treat it as a secret. If no heartbeat arrives within interval + grace, PulseWatch opens an incident; the next heartbeat recovers it.

### Private/internal targets

Only enable **Allow private network targets** on a trusted private worker. Public workers block localhost, private ranges, metadata endpoints and reserved addresses after DNS resolution and redirects. A blocked target is logged as an engine error, not as Down.

## Understanding status

| Status | Meaning |
| --- | --- |
| Up | Last checks succeeded and were within the slow threshold |
| Degraded | Successful but slow, or failing below the failure threshold |
| Down | Failure threshold reached; an incident is open |
| Paused | Manually paused; no checks and no SLA coverage |
| Maintenance | Inside an active maintenance window |
| Unknown | No data yet or the monitoring engine could not perform a valid check |

Engine errors do not count toward failure thresholds. A target is never marked Down only because the worker had an internal error.

## Incident response

**Incidents** lists Open, Acknowledged and Resolved incidents. Open an incident to:

- Acknowledge it.
- Assign it to a workspace member.
- Change severity P1–P4.
- Record root cause and downtime classification.
- Add internal notes.
- Resolve it with resolution notes.
- Publish customer-safe updates to connected status pages.
- Export the incident timeline as CSV.

Downtime classification controls adjusted SLA calculations:

- Internal / External / Planned Maintenance / Unknown.
- An SLA policy chooses which classes are excluded from **adjusted** uptime.
- **Actual uptime is never adjusted.** Both values are always shown.
- Every classification change is written to the audit log.

## Alerts

**Alert Channels** has three tabs:

1. **Channels** — email via Resend or SMTP, Telegram, Slack, Teams, Discord, webhook, in-app. Email channels accept multiple recipient addresses and an optional From address. Before using Resend, add the workspace Resend API key in **Settings → Email delivery**. The key is stored encrypted per workspace. Test each channel.
2. **Rules** — choose all monitors, a group or a single monitor; events; channels; optional delay, repeat interval, escalation levels and quiet-hours schedule.
3. **Delivery log** — sent, failed, suppressed and pending attempts with provider errors.

Per-monitor routing is also available while creating/editing a monitor: select channels to create a monitor-specific rule. Leaving all channels unchecked falls back to workspace-wide rules.

Incident Down/Recovery alerts are deduplicated. Changing severity or classification does not resend the Down alert. Repeat/escalation rules do.

## Maintenance windows

**Maintenance Windows → New window.**

- One-time or recurring (daily/weekly).
- Choose timezone, start/end, affected monitors and whether alerts are suppressed.
- Checks continue during maintenance; results are stored as maintenance and excluded from availability.
- Maintenance appears separately in reports and on public status pages.
- Pausing a window stops future recurrence.

## Status pages

**Status Pages → New status page.**

- Choose a public or private page; optionally set an access password.
- Select services and optionally override display/group names.
- Set brand color, logo URL and custom domain.
- Publish when ready. Drafts are visible only to signed-in workspace members.
- Public pages show overall status, grouped service status, 90-day history, incident updates and scheduled maintenance. Targets, errors, IPs and credentials are never shown.

Publish incident updates from the incident detail page. Choose the stage (Investigating, Identified, Monitoring, Resolved) and the target status page.

## Reports and SLA

**Reports** provides:

- Actual/adjusted uptime, downtime, incidents, MTTR, MTTD, MTBF, average/P95 response, SLA compliance.
- Time ranges: 24h, 7d, 30d, 90d, today, week, month, previous month, quarter, year, custom.
- Per-monitor breakdown with budget remaining and SLA status.
- Downtime classification breakdown.
- CSV, Excel and PDF exports.

**SLA policies** are configured per monitor or monitor group:

- Targets 99%, 99.5%, 99.9%, 99.95%, 99.99% or custom.
- Evaluation period monthly/quarterly/yearly/rolling 30 days.
- Excluded downtime classifications.
- Insufficient data is shown explicitly and excluded from compliance rather than treated as 0% or 100%.

## Settings

- **Profile** — name, timezone, notification preferences, password.
- **Workspace** — name, timezone, logo, brand color, raw check retention, private-target policy.
- **Members** — roles and invitations.
- **API keys** — read-only or read/write bearer keys; shown once.
- **System health** — database, workers, queue depth, oldest queued job.

## Activity logs

Owners and Admins can view an immutable audit trail of configuration, permissions, downtime classification, exports and tests. Click a row to inspect before/after JSON and metadata.

## Keyboard shortcut

`Ctrl/Cmd + K` opens global search for monitors and pages.
