import { getPool } from "@/db";
import { queueStats } from "@/lib/queue";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const started = Date.now();
  try {
    await getPool().query("SELECT 1");
    const workers = await getPool().query<{
      worker_id: string;
      kind: string;
      status: string;
      last_seen_at: Date;
      jobs_processed: number;
      version: string;
    }>(
      `SELECT worker_id, kind, status, last_seen_at, jobs_processed, version
       FROM worker_heartbeats WHERE last_seen_at > NOW() - INTERVAL '90 seconds'
       ORDER BY last_seen_at DESC`,
    );
    const queue = await queueStats();
    const healthyWorkers = workers.rows.filter((w) => new Date(w.last_seen_at).getTime() > Date.now() - 90_000);
    return Response.json(
      {
        status: healthyWorkers.length > 0 ? "healthy" : "degraded",
        database: "connected",
        workers: healthyWorkers.map((w) => ({
          workerId: w.worker_id,
          kind: w.kind,
          status: w.status,
          lastSeenAt: w.last_seen_at,
          jobsProcessed: Number(w.jobs_processed),
          version: w.version,
        })),
        queue,
        responseTimeMs: Date.now() - started,
        timestamp: new Date().toISOString(),
        version: process.env.npm_package_version ?? "1.0.0",
      },
      { status: 200, headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      {
        status: "unhealthy",
        database: "disconnected",
        error: (error as Error).message,
        timestamp: new Date().toISOString(),
      },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }
}
