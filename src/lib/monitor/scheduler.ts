import { getPool } from "@/db";
import { getEnv } from "@/lib/env";

/**
 * Move every due monitor's next_check_at forward and insert its check job in the
 * same transaction. FOR UPDATE SKIP LOCKED lets multiple schedulers run safely.
 */
export async function scheduleDueMonitors(limit = 250): Promise<number> {
  const pool = getPool();
  const client = await pool.connect();
  let inserted = 0;
  try {
    await client.query("BEGIN");
    const due = await client.query<{
      id: string;
      workspace_id: string;
      interval_seconds: number;
      next_check_at: Date;
      type: string;
    }>(
      `WITH due AS (
         SELECT id FROM monitors
         WHERE is_paused = false
           AND deleted_at IS NULL
           AND current_status <> 'paused'
           AND next_check_at IS NOT NULL
           AND next_check_at <= NOW()
         ORDER BY next_check_at ASC
         LIMIT $1
         FOR UPDATE SKIP LOCKED
       )
       UPDATE monitors m
       SET next_check_at = NOW() + make_interval(secs => CASE
             WHEN m.type = 'heartbeat' THEN LEAST(m.interval_seconds, 60)
             ELSE m.interval_seconds
           END),
           updated_at = NOW()
       FROM due
       WHERE m.id = due.id
       RETURNING m.id, m.workspace_id, m.interval_seconds, m.next_check_at, m.type`,
      [limit],
    );

    for (const row of due.rows) {
      const dedupe = `check:${row.id}:${new Date(row.next_check_at).getTime()}`;
      const result = await client.query(
        `INSERT INTO jobs (type, payload, status, priority, run_at, max_attempts, dedupe_key)
         VALUES ('monitor.check', $1::jsonb, 'queued', 0, NOW(), 3, $2)
         ON CONFLICT (dedupe_key) DO NOTHING`,
        [
          JSON.stringify({
            monitorId: row.id,
            workspaceId: row.workspace_id,
            kind: "scheduled",
          }),
          dedupe,
        ],
      );
      inserted += result.rowCount ?? 0;
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  return inserted;
}

export async function enqueueMonitorCheck(input: {
  monitorId: string;
  workspaceId: string;
  kind: "manual" | "confirmation" | "heartbeat";
  runAt?: Date;
}): Promise<string | null> {
  const { enqueueJob } = await import("@/lib/queue");
  const key =
    input.kind === "manual"
      ? `manual:${input.monitorId}:${Date.now()}`
      : input.kind === "heartbeat"
        ? `heartbeat:${input.monitorId}:${Math.floor(Date.now() / 1000)}`
        : `confirm:${input.monitorId}:${Date.now()}`;
  return enqueueJob({
    type: "monitor.check",
    payload: { monitorId: input.monitorId, workspaceId: input.workspaceId, kind: input.kind },
    runAt: input.runAt ?? new Date(),
    dedupeKey: key,
    priority: input.kind === "manual" ? 10 : 5,
  });
}

export function schedulerCheckIntervalMs(): number {
  return Math.max(1000, Number(process.env.SCHEDULER_INTERVAL_MS ?? 2000));
}

export function workerLocation(): string {
  return getEnv().WORKER_LOCATION;
}
