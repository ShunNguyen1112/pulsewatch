import { getPool } from "@/db";

export type JobType =
  | "monitor.check"
  | "alert.notify"
  | "incident.reminder"
  | "aggregate.rollup"
  | "retention.cleanup"
  | "sla.scan";

export type QueueJob = {
  id: string;
  type: JobType;
  payload: Record<string, unknown>;
  attempts: number;
  max_attempts: number;
  locked_by: string | null;
};

export type EnqueueInput = {
  type: JobType;
  payload: Record<string, unknown>;
  runAt?: Date;
  priority?: number;
  maxAttempts?: number;
  dedupeKey?: string;
};

/** Enqueue a durable job. A duplicate dedupe key is a no-op. */
export async function enqueueJob(input: EnqueueInput): Promise<string | null> {
  const pool = getPool();
  const result = await pool.query<{ id: string }>(
    `INSERT INTO jobs (type, payload, status, priority, run_at, max_attempts, dedupe_key)
     VALUES ($1, $2::jsonb, 'queued', $3, $4, $5, $6)
     ON CONFLICT (dedupe_key) DO NOTHING
     RETURNING id`,
    [
      input.type,
      JSON.stringify(input.payload),
      input.priority ?? 0,
      input.runAt ?? new Date(),
      input.maxAttempts ?? 3,
      input.dedupeKey ?? null,
    ],
  );
  return result.rows[0]?.id ?? null;
}

/** Atomically claim one due job. Safe across any number of worker replicas. */
export async function claimJob(workerId: string, lockMs = 120_000): Promise<QueueJob | null> {
  const pool = getPool();
  const result = await pool.query<QueueJob>(
    `WITH candidate AS (
       SELECT id FROM jobs
       WHERE status = 'queued' AND run_at <= NOW()
       ORDER BY priority DESC, run_at ASC
       FOR UPDATE SKIP LOCKED
       LIMIT 1
     )
     UPDATE jobs j
     SET status = 'running',
         attempts = j.attempts + 1,
         locked_at = NOW(),
         locked_by = $1,
         locked_until = NOW() + ($2 || ' milliseconds')::interval,
         updated_at = NOW()
     FROM candidate c
     WHERE j.id = c.id
     RETURNING j.id, j.type, j.payload, j.attempts, j.max_attempts, j.locked_by`,
    [workerId, String(lockMs)],
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    ...row,
    payload: typeof row.payload === "string" ? JSON.parse(row.payload) : row.payload,
    attempts: Number(row.attempts),
    max_attempts: Number(row.max_attempts),
  };
}

export async function completeJob(jobId: string): Promise<void> {
  await getPool().query(
    `UPDATE jobs SET status = 'done', completed_at = NOW(), updated_at = NOW(), locked_until = NULL WHERE id = $1`,
    [jobId],
  );
}

export async function failJob(job: QueueJob, error: string, retryDelayMs?: number): Promise<void> {
  const canRetry = job.attempts < job.max_attempts;
  const delay = retryDelayMs ?? Math.min(300_000, 2 ** job.attempts * 5_000);
  if (canRetry) {
    await getPool().query(
      `UPDATE jobs
       SET status = 'queued', run_at = NOW() + ($2 || ' milliseconds')::interval,
           last_error = $3, locked_at = NULL, locked_by = NULL, locked_until = NULL, updated_at = NOW()
       WHERE id = $1`,
      [job.id, String(delay), error.slice(0, 4000)],
    );
  } else {
    await getPool().query(
      `UPDATE jobs
       SET status = 'failed', last_error = $2, completed_at = NOW(), locked_at = NULL, locked_until = NULL, updated_at = NOW()
       WHERE id = $1`,
      [job.id, error.slice(0, 4000)],
    );
  }
}

/** Return jobs whose lease expired (for example after a worker crash) back to the queue. */
export async function reapStaleJobs(): Promise<number> {
  const result = await getPool().query(
    `UPDATE jobs
     SET status = (CASE WHEN attempts >= max_attempts THEN 'failed' ELSE 'queued' END)::job_status,
         run_at = NOW(),
         locked_at = NULL, locked_by = NULL, locked_until = NULL,
         last_error = COALESCE(last_error, 'Worker lease expired'),
         completed_at = CASE WHEN attempts >= max_attempts THEN NOW() ELSE NULL END,
         updated_at = NOW()
     WHERE status = 'running' AND locked_until < NOW()
     RETURNING id`,
  );
  return result.rowCount ?? 0;
}

export async function queueStats(): Promise<{
  queued: number;
  running: number;
  failed: number;
  oldestQueuedSeconds: number | null;
}> {
  const result = await getPool().query<{
    queued: string;
    running: string;
    failed: string;
    oldest: string | null;
  }>(
    `SELECT
       COUNT(*) FILTER (WHERE status = 'queued') AS queued,
       COUNT(*) FILTER (WHERE status = 'running') AS running,
       COUNT(*) FILTER (WHERE status = 'failed') AS failed,
       EXTRACT(EPOCH FROM (NOW() - MIN(run_at) FILTER (WHERE status = 'queued'))) AS oldest
     FROM jobs`,
  );
  const row = result.rows[0];
  return {
    queued: Number(row?.queued ?? 0),
    running: Number(row?.running ?? 0),
    failed: Number(row?.failed ?? 0),
    oldestQueuedSeconds: row?.oldest ? Math.max(0, Math.round(Number(row.oldest))) : null,
  };
}

export async function cleanupJobs(days = 7): Promise<number> {
  const result = await getPool().query(
    `DELETE FROM jobs WHERE status IN ('done','failed') AND updated_at < NOW() - ($1 || ' days')::interval`,
    [String(days)],
  );
  return result.rowCount ?? 0;
}
