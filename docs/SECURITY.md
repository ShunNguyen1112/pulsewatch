# Security

## Threat model

PulseWatch is multi-tenant inside a single deployment. The main assets are monitoring targets, incident data, alert credentials, user sessions and audit history. The primary threats are:

- Cross-workspace data access.
- SSRF from a malicious or careless monitor configuration.
- Credential leakage from alert channel configs, request headers or backups.
- CSRF against cookie-authenticated mutations.
- Brute-force login and API abuse.
- Webhook spoofing or SSRF via alert destinations.
- Marking a target Down because the monitoring engine failed (false incident).

## Authentication

- Auth.js v5 Credentials provider, JWT strategy, 7-day session, 1-hour rolling update.
- Passwords hashed with bcrypt cost 12.
- Login rate limited per IP and per email; 8 failed attempts lock the account for 15 minutes.
- Account status and workspace role are re-read from the database on every request, so disabling a user or changing a role takes effect without waiting for a token refresh.
- Session cookies are HttpOnly, SameSite=Lax, `Secure` in production.
- Sign-out clears the Auth.js session cookie.

## Authorization

Roles: `owner`, `admin`, `operator`, `viewer`.

| Capability | Owner | Admin | Operator | Viewer |
| --- | --- | --- | --- | --- |
| Read monitors/incidents/reports | ✓ | ✓ | ✓ | ✓ |
| Create/edit monitors, run checks | ✓ | ✓ | ✓ | — |
| Delete monitors | ✓ | ✓ | — | — |
| Acknowledge/assign/resolve/classify incidents | ✓ | ✓ | ✓ | — |
| Manage maintenance and status page content | ✓ | ✓ | ✓ | — |
| Manage alert channels/rules | ✓ | ✓ | — | — |
| Manage members/invites/API keys | ✓ | ✓ | — | — |
| Manage workspace/SLA policies | ✓ | ✓ | — | — |
| View audit logs | ✓ | ✓ | — | — |
| Delete workspace / transfer ownership | ✓ | — | — | — |

Every data query is scoped by `workspaceId`. The active workspace comes from an HttpOnly cookie whose membership is verified on each request. API keys are bound to exactly one workspace.

## CSRF

`requireApiContext()` enforces an `Origin` header match against `APP_URL`/`AUTH_URL` for every non-GET/HEAD/OPTIONS request. Exceptions:

- Auth.js sign-in uses its own CSRF token.
- API-key requests (`Authorization: Bearer pw_live_…`) are not cookie-authenticated and skip Origin checks.
- The public heartbeat endpoint is a capability URL with a high-entropy token and no cookie auth.
- Status page password unlock is public and rate limited; it only sets a status-page access cookie.

Requests without an Origin header are rejected for cookie mutations. This blocks cross-site form submissions and fetch calls.

## SSRF protection

`src/lib/ssrf.ts`:

- Rejects non-HTTP(S) schemes and credentials embedded in URLs.
- Blocks `localhost`, `.localhost`, `.local`, `.internal`, `metadata.google.internal` and cloud metadata names.
- Blocks IPv4: loopback, RFC1918, CGNAT, link-local, multicast, reserved, documentation and broadcast ranges.
- Blocks IPv6: loopback, unspecified, unique-local, link-local, multicast, documentation and IPv4-mapped private addresses.
- Resolves DNS with `dns.lookup({all:true})` and rejects if **any** address is blocked.
- Follows redirects manually (max 5), revalidating every hop.
- Passes a custom `lookup` to Undici so the address used by the socket is validated again, closing the DNS-rebinding window.
- Applies to HTTP/API/keyword, TLS, TCP and DNS checks and outbound alert webhooks.

HTTP checks verify TLS by default. A per-monitor `verifyTls: false` option exists for availability checks of sites with an expired or invalid certificate; use an SSL monitor for certificate-expiry coverage. Do not disable it for endpoints carrying credentials.
- A blocked target is recorded as an **engine error**, not a Down monitor, and never opens an incident.

Private monitoring is opt-in only when the worker environment has `WORKER_ALLOW_PRIVATE_TARGETS=true` **and** the monitor has `allowPrivateTargets=true`. Only run such a worker inside a trusted network.

## Encryption at rest

- AES-256-GCM with a random 12-byte IV and authentication tag.
- `APP_ENCRYPTION_KEY` must be 32 bytes (64 hex chars).
- Stored values use `enc:v1:<iv>:<tag>:<ciphertext>`.
- Encrypted fields: alert channel configuration (including Resend/SMTP recipient and From settings), the per-workspace Resend API key, monitor custom headers, monitor auth (basic/bearer), and all derived secrets.
- The Resend API key is stored encrypted in `workspace_email_settings` and scoped to one workspace. It is never returned by the API or stored in channel config. The SMTP password remains a server-side environment secret.
- Decryption failures are surfaced as engine/config errors, never silently ignored.
- API keys are stored only as SHA-256 hashes; the raw key is returned once at creation.
- Heartbeat tokens are capability secrets, shown only to authorized users and stored in the database.

Rotating `APP_ENCRYPTION_KEY` requires a re-encryption migration; this build does not perform that automatically. Keep the key backed up with the database.

## Injection and XSS

- Drizzle ORM uses parameterized queries. Raw SQL strings in the codebase have bind parameters, never interpolated user input.
- React escapes all rendered content. Public incident updates are rendered as text, not HTML.
- No `dangerouslySetInnerHTML` is used for user data.
- Content Security Policy restricts scripts/styles to self (inline/eval required by Next.js dev/runtime bundles), frames are denied, and only HTTPS images are allowed.
- API docs are a static HTML response with server-controlled content.

## API abuse

PostgreSQL-backed fixed-window rate limits are shared across web replicas:

- API 600/min per IP.
- Login IP/email.
- Registration 8/hour.
- Manual checks 12/min per monitor/workspace.
- Heartbeat 120/min.
- Status page unlock 8/5min.
- Webhook delivery has a 15s timeout and max response read.

## Secrets handling

- `.env` and `.env.local` are gitignored and excluded from the Docker build context.
- `APP_ENCRYPTION_KEY` and `AUTH_SECRET` are never logged.
- Alert errors are truncated and stored in `notification_logs`; they can contain provider response messages but not decrypted credentials.
- API documentation examples use placeholders, never real values.
- Seed credentials come only from environment variables; no credentials are hardcoded in source.

## Audit logging

Audit events are written for:

- Workspace/member/invite/API-key changes.
- Monitor create/update/delete/pause/resume/manual check requests.
- Incident acknowledgement, assignment, severity, downtime classification, resolution and public updates.
- Alert channel/rule changes and tests.
- Maintenance and status page changes.
- Report exports.
- Profile and password changes.

Downtime classification changes include before/after values and `metadata.affectsKpi=true`.

## Backups

Backups contain encrypted secrets and password hashes. Treat dump files as production secrets. Encrypt off-site backups and restrict access. Without `APP_ENCRYPTION_KEY`, encrypted fields cannot be recovered.

## Reporting a vulnerability

Do not open a public issue containing exploit details. Contact the deployment owner or repository maintainers privately with reproduction steps and affected versions.
