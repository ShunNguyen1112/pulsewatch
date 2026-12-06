# Testing and acceptance

## Automated tests

```bash
npm test
```

Result at the time of writing: **11 test files, 36 tests passing**.

| File | Scope |
| --- | --- |
| `tests/unit/ssrf.test.ts` | Private/loopback/metadata ranges, URL schemes, credentials, safe public URL |
| `tests/unit/crypto.test.ts` | AES-GCM round trip, tamper rejection, API-key hashing |
| `tests/unit/maintenance.test.ts` | Once, daily, weekly and paused maintenance windows |
| `tests/unit/periods.test.ts` | Day/week/month/quarter/year and custom ranges |
| `tests/unit/validation.test.ts` | Monitor schema, URL/auth/port/keyword/interval rules |
| `tests/unit/permissions.test.ts` | Role capability matrix |
| `tests/unit/history.test.ts` | 90-day compact history encoding/decoding and unknown handling |
| `tests/integration/state-machine.test.ts` | Failure threshold, incident open, recovery threshold, resolve, engine errors never Down |
| `tests/integration/stats.test.ts` | Time-weighted uptime, downtime and no-data coverage |
| `tests/integration/sla.test.ts` | Actual vs adjusted uptime with an approved downtime exclusion |
| `tests/integration/queue.test.ts` | Dedupe, exactly-once claims and expired-lease recovery |

Integration tests create isolated workspaces and delete them afterwards. The queue test drains queued jobs; run it with no production worker attached. Do not point `DATABASE_URL` at production when running tests.

Static checks:

```bash
npm run typecheck
npm run build
npm run lint
```

## Acceptance matrix

| Scenario | Verification | Result |
| --- | --- | --- |
| Website normal | Real HTTP monitor `https://example.com` returns 200/up | Pass |
| Website stopped | `https://httpbin.org/status/500` with expected 200 | Pass — Down, incident opened once |
| Website recovered | Target changed to `/status/200`, two successes | Pass — incident resolved, recovery alert sent |
| HTTP 500 | Same as above | Pass — `error_type=http_status` |
| HTTP timeout | `httpbin.org/delay/10`, 1.5s timeout | Pass — Down, `error_type=timeout` |
| DNS failure | Randomized nonexistent `.example.com` | Pass — Down, `error_type=dns`; engine-error classification fixed |
| SSL expiration | `expired.badssl.com` from worker | Worker marked Down via TLS timeout/reset in this network; certificate-expiry branch exists but this environment could not complete a handshake. Not counted as a pass for expiry-specific logic. |
| Slow response | example.com with 100 ms threshold, ~122 ms response | Pass — Degraded, no incident |
| Missing heartbeat | Set last heartbeat 10 minutes old, manual check | Pass — Down, `heartbeat_missing`, incident; next heartbeat recovered |
| Notification failure | Email channel without SMTP/Resend | Pass — `failed` log with explicit provider error |
| Resend delivery | Test channel + real glados incident | Pass — Resend API returned delivered; logs show `sent` to configured recipient |
| BOO monitors | 8 URLs added at 300s interval | Pass — all 8 up. `glados.boo.vn` initially failed strict TLS (`certificate has expired`), then passed after disabling TLS verification for that HTTP monitor; incident and recovery email both delivered |
| HTTP TLS verification off | `glados.boo.vn` with expired certificate | Pass — HTTP 200, status Up; certificate expiry is intentionally not part of this HTTP check |
| Bulk timeout | POST `/api/monitors/bulk-timeout` with `timeoutMs: 30000` | Pass — 8 monitors updated; audit log written |
| HTTP transient retry | Timeout/connection reset on first attempt | Implemented — one retry after 500 ms; second failure records Down |
| Worker restart | Kill worker, restart; scheduler/consumers resume | Pass — heartbeats return, queued jobs processed, no duplicate checks |
| Database connection failure | Not exercised against a live outage | Covered by health endpoint error path and worker catch/lease recovery; run a chaos test before production sign-off |
| Duplicate jobs | Enqueue same dedupe key twice; claim concurrently | Pass — one row, one claim |
| Maintenance window | Active window on a monitor | Pass — checks stored as `maintenance`, no incident/alert |
| SLA calculation | Integration fixture: 30 min downtime, planned-maintenance exclusion | Pass — actual ≈83.33%, adjusted ≈100%, status `passed` for adjusted, `failed` for actual |
| User permission | Viewer account vs POST monitor | Pass — read 200, write 403 |
| SSRF attempt | HTTP monitor to `127.0.0.1:3000` | Pass — engine error `ssrf_blocked`, status Unknown, zero incidents |
| No-data handling | Integration fixture with only two checks across three hours | Pass — monitored time <1,000s, no-data >3,000s, not inflated |
| Public status page | Isolated test status page, unauthenticated request | Pass — no targets/errors exposed |
| API key | Create read key, call `/api/v1/monitors`, revoke | Pass — 200 then 401 after revocation (revocation manually observed) |

## Evidence from live runs

### Incident open, dedupe and recover

Two checks to an expected-500 endpoint produced four recorded failures including the explicit confirmation check. Only **one** incident and one Down notification were created. After changing the target to 200 and two successes, the incident resolved with an 18-second duration and exactly one recovery notification.

### SSRF

```
current_status: unknown
consecutive_failures: 0
status: unknown
is_engine_error: true
error_type: ssrf_blocked
incidents: 0
```

### Maintenance

An active window stored checks with status `maintenance`; the monitor state was `maintenance`; open incidents for that monitor remained 0.

### DNS fallback

The local environment blocks UDP DNS from c-ares. The worker fell back to DNS-over-HTTPS (`metadata.resolver = doh`) and recorded a real success instead of a false Down. A genuinely nonexistent hostname was still classified as a target DNS failure.

## Load test

The repository includes a scale test that creates temporary paused monitors, benchmarks the dashboard/list/API responses, and removes the data.

```bash
# Requires the app to be running and the database reachable.
LOADTEST_MONITORS=1000 LOADTEST_REQUESTS=30 LOADTEST_CONCURRENCY=10 npm run loadtest
```

Measured on this development machine with 1,000 monitors and embedded PGlite:

| Endpoint | Requests | Errors | p50 | p95 | Avg response |
| --- | ---: | ---: | ---: | ---: | ---: |
| `/api/dashboard` | 10 | 0 | 1,720 ms | 2,729 ms | 577 KB |
| `/api/monitors` | 10 | 0 | 1,226 ms | 1,728 ms | 1,214 KB |
| `/api/v1/monitors` | 10 | 0 | 637 ms | 1,301 ms | 344 KB |

The 90-day history was compacted from JSON objects to a 90-character status string before this run, reducing the dashboard payload from ~11.2 MB to ~577 KB.

**Caveat:** PGlite serializes all database connections and is not representative of production PostgreSQL. The measured latency is dominated by the embedded database, not application logic. Re-run against PostgreSQL 17 with `LOADTEST_BASE_URL` before making a production capacity claim. The acceptable production target should be verified on the actual VPS.

## Worker and queue verification

- `worker_heartbeats` updates every 10 seconds.
- `/api/health` returns workers and queue depth.
- Expired leases return jobs to `queued`; no manual intervention.
- Scheduler and job insertion share a transaction, so a crash between scheduling and enqueue cannot lose a tick.
- Unique `jobs.dedupe_key` prevents duplicate monitor checks.
- Unique partial index `incidents_one_open_per_monitor_uq` prevents multiple open incidents for the same monitor.

## Not yet covered by an automated test

- Certificate expiry with a controlled expired-certificate fixture (the code path exists; the public badssl host was unreachable at TLS handshake in this network).
- A live database outage during active checks (health path and retry/lease logic exist).
- Browser E2E assertions beyond scripted screenshots and API-level UI loading.
- Full multi-location consensus.

These should be added to CI before a regulated production sign-off.
