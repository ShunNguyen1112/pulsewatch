import "../src/lib/load-env";
import fs from "node:fs";
import { and, eq, inArray, like } from "drizzle-orm";
import { closeDb, getDb } from "@/db";
import { apiKeys, monitors, workspaces } from "@/db/schema";
import { generateApiKey } from "@/lib/crypto";

type Result = { endpoint: string; ms: number; status: number; bytes: number };

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]!;
}

async function main() {
  if (process.env.NODE_ENV === "production" && process.env.ALLOW_LOADTEST !== "true") {
    throw new Error("Refusing to run a load test against production. Set ALLOW_LOADTEST=true to override.");
  }
  const base = (process.env.LOADTEST_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
  const count = Math.max(10, Math.min(2000, Number(process.env.LOADTEST_MONITORS ?? 1000)));
  const requests = Math.max(10, Math.min(500, Number(process.env.LOADTEST_REQUESTS ?? 40)));
  const concurrency = Math.max(1, Math.min(50, Number(process.env.LOADTEST_CONCURRENCY ?? 10)));
  const db = getDb();

  let workspaceId = process.env.LOADTEST_WORKSPACE_ID;
  if (!workspaceId) {
    const [workspace] = await db.select({ id: workspaces.id }).from(workspaces).limit(1);
    workspaceId = workspace?.id;
  }
  if (!workspaceId) throw new Error("No workspace found; seed the database first or set LOADTEST_WORKSPACE_ID");

  const prefix = `Loadtest ${Date.now()}`;
  const key = generateApiKey();
  const [apiKey] = await db
    .insert(apiKeys)
    .values({
      workspaceId,
      name: `${prefix} key`,
      keyPrefix: key.prefix,
      keyHash: key.hash,
      scopes: ["read"],
      expiresAt: new Date(Date.now() + 3600_000),
    })
    .returning();
  console.log(`Creating ${count} paused test monitors in workspace ${workspaceId}…`);

  try {
    for (let offset = 0; offset < count; offset += 100) {
      const batch = Array.from({ length: Math.min(100, count - offset) }, (_, index) => ({
        workspaceId: workspaceId!,
        name: `${prefix} ${offset + index + 1}`,
        type: "http" as const,
        target: `https://example.com/loadtest/${offset + index + 1}`,
        method: "GET",
        intervalSeconds: 3600,
        timeoutMs: 5000,
        expectedStatusCodes: [200],
        failureThreshold: 3,
        recoveryThreshold: 2,
        currentStatus: "paused" as const,
        isPaused: true,
        nextCheckAt: null,
        config: {},
        description: "Temporary load-test monitor. Removed automatically.",
      }));
      await db.insert(monitors).values(batch);
    }
    console.log("Monitors created. Warming up…");
    await new Promise((resolve) => setTimeout(resolve, 1000));

    const endpoints = ["/api/dashboard", "/api/monitors", "/api/v1/monitors"];
    const results: Result[] = [];
    let cursor = 0;
    const startedAt = Date.now();

    async function worker() {
      while (cursor < requests) {
        const index = cursor++;
        const endpoint = endpoints[index % endpoints.length]!;
        const start = performance.now();
        try {
          const response = await fetch(`${base}${endpoint}`, {
            headers: { authorization: `Bearer ${key.raw}` },
            signal: AbortSignal.timeout(60_000),
          });
          const bytes = (await response.arrayBuffer()).byteLength;
          results.push({ endpoint, ms: performance.now() - start, status: response.status, bytes });
        } catch (error) {
          results.push({ endpoint, ms: performance.now() - start, status: 0, bytes: 0 });
        }
      }
    }
    await Promise.all(Array.from({ length: concurrency }, () => worker()));
    const duration = (Date.now() - startedAt) / 1000;

    const report = endpoints.map((endpoint) => {
      const rows = results.filter((r) => r.endpoint === endpoint);
      const latencies = rows.map((r) => r.ms);
      const errors = rows.filter((r) => r.status === 0 || r.status >= 400).length;
      return {
        endpoint,
        requests: rows.length,
        errors,
        p50: Math.round(percentile(latencies, 50)),
        p95: Math.round(percentile(latencies, 95)),
        p99: Math.round(percentile(latencies, 99)),
        max: Math.round(Math.max(...latencies)),
        avgResponseKb: Math.round((rows.reduce((sum, r) => sum + r.bytes, 0) / Math.max(1, rows.length) / 1024) * 10) / 10,
      };
    });

    const output = {
      base,
      monitors: count,
      requests,
      concurrency,
      durationSeconds: Number(duration.toFixed(2)),
      requestsPerSecond: Number((requests / duration).toFixed(2)),
      totalErrors: results.filter((r) => r.status === 0 || r.status >= 400).length,
      endpoints: report,
      generatedAt: new Date().toISOString(),
    };
    console.log(JSON.stringify(output, null, 2));
    fs.writeFileSync("loadtest-results.json", `${JSON.stringify(output, null, 2)}\n`);
  } finally {
    console.log("Cleaning up load-test data…");
    await db.delete(monitors).where(and(eq(monitors.workspaceId, workspaceId), like(monitors.name, `${prefix}%`)));
    await db.delete(apiKeys).where(eq(apiKeys.id, apiKey.id));
    await closeDb();
  }
}

main().catch(async (error) => {
  console.error("Load test failed:", error);
  await closeDb().catch(() => undefined);
  process.exit(1);
});
