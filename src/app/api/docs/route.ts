import { APP_NAME } from "@/lib/constants";

export const runtime = "nodejs";

const endpoints = [
  { method: "GET", path: "/api/v1/monitors", scope: "read", description: "List monitors in the workspace." },
  { method: "POST", path: "/api/v1/monitors", scope: "write", description: "Create a monitor. Uses the same schema as the dashboard." },
  { method: "GET", path: "/api/v1/monitors/{id}", scope: "read", description: "Get one monitor with recent checks and incidents." },
  { method: "GET", path: "/api/v1/incidents", scope: "read", description: "List incidents, newest first. Supports status and pagination." },
];

export async function GET() {
  const rows = endpoints
    .map(
      (endpoint) => `<tr>
        <td><span class="method ${endpoint.method.toLowerCase()}">${endpoint.method}</span></td>
        <td><code>${endpoint.path}</code></td>
        <td><span class="scope">${endpoint.scope}</span></td>
        <td>${endpoint.description}</td>
      </tr>`,
    )
    .join("");
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${APP_NAME} API documentation</title>
  <style>
    :root { color-scheme: light dark; --bg:#fff; --fg:#18181b; --muted:#71717a; --border:#e4e4e7; --code:#f4f4f5; --accent:#16a34a; }
    @media (prefers-color-scheme: dark) { :root { --bg:#0b0b0d; --fg:#fafafa; --muted:#a1a1aa; --border:#27272a; --code:#18181b; } }
    * { box-sizing:border-box; }
    body { margin:0; background:var(--bg); color:var(--fg); font:14px/1.6 Inter,ui-sans-serif,system-ui,-apple-system,sans-serif; }
    main { max-width:900px; margin:0 auto; padding:48px 24px; }
    h1 { font-size:26px; letter-spacing:-.02em; margin:0 0 8px; }
    h2 { font-size:16px; margin:32px 0 8px; }
    p { color:var(--muted); }
    a { color:var(--accent); }
    code { background:var(--code); border-radius:5px; padding:2px 5px; font:12px ui-monospace,SFMono-Regular,Menlo,monospace; }
    pre { background:var(--code); border:1px solid var(--border); border-radius:8px; padding:16px; overflow:auto; font:12px/1.7 ui-monospace,SFMono-Regular,Menlo,monospace; }
    table { width:100%; border-collapse:collapse; margin:12px 0; border:1px solid var(--border); border-radius:8px; overflow:hidden; }
    th, td { text-align:left; padding:10px 12px; border-bottom:1px solid var(--border); vertical-align:top; }
    th { font-size:10px; text-transform:uppercase; letter-spacing:.08em; color:var(--muted); }
    tr:last-child td { border-bottom:0; }
    .method { font:11px ui-monospace,monospace; font-weight:600; }
    .get { color:#2563eb; } .post { color:#16a34a; }
    .scope { font-size:10px; text-transform:uppercase; border:1px solid var(--border); border-radius:4px; padding:1px 5px; color:var(--muted); }
    .note { border-left:2px solid var(--accent); padding-left:12px; }
  </style>
</head>
<body>
<main>
  <h1>${APP_NAME} API</h1>
  <p>Public REST API for monitors and incidents. All timestamps are UTC ISO-8601. Responses are JSON unless noted.</p>

  <h2>Authentication</h2>
  <p>Create a scoped key in <strong>Settings → API keys</strong>. Send it as a bearer token:</p>
  <pre>curl -H "Authorization: Bearer pw_live_…" \\
  ${process.env.APP_URL ?? "http://localhost:3000"}/api/v1/monitors</pre>
  <p class="note">Keys are hashed at rest, scoped to one workspace, and can be revoked at any time. <code>read</code> keys are read-only; <code>write</code> keys may create monitors.</p>

  <h2>Endpoints</h2>
  <table>
    <thead><tr><th>Method</th><th>Path</th><th>Scope</th><th>Description</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>

  <h2>List monitors</h2>
  <pre>curl -s -H "Authorization: Bearer $PULSEWATCH_KEY" \\
  "${process.env.APP_URL ?? "http://localhost:3000"}/api/v1/monitors"</pre>
  <pre>{
  "data": [
    {
      "id": "…",
      "name": "Production API",
      "type": "http",
      "target": "https://api.example.com/health",
      "status": "up",
      "lastResponseTimeMs": 142,
      "lastCheckedAt": "2026-12-04T03:20:00.000Z"
    }
  ],
  "meta": { "total": 1, "workspaceId": "…" }
}</pre>

  <h2>Create a monitor</h2>
  <pre>curl -X POST -H "Authorization: Bearer $PULSEWATCH_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"name":"Docs","type":"http","target":"https://example.com","intervalSeconds":60}' \\
  "${process.env.APP_URL ?? "http://localhost:3000"}/api/v1/monitors"</pre>

  <h2>Rate limits</h2>
  <p>API requests are limited to 600 requests per minute per client IP. Exceeding the limit returns <code>429</code> with a <code>Retry-After</code> header.</p>

  <h2>Errors</h2>
  <pre>{ "error": "Human-readable message", "code": "machine_readable_code" }</pre>

  <p style="margin-top:40px"><a href="/api/openapi.json">OpenAPI 3.1 specification</a> · <a href="/dashboard">Back to ${APP_NAME}</a></p>
</main>
</body>
</html>`;
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=300" } });
}
