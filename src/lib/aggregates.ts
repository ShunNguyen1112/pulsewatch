import { getPool } from "@/db";

const HOUR_SQL = `
INSERT INTO uptime_hourly (
  monitor_id, bucket_start, total_checks, up_checks, down_checks, degraded_checks,
  maintenance_checks, unknown_checks, avg_response_ms, p95_response_ms,
  downtime_seconds, maintenance_seconds
)
SELECT
  c.monitor_id,
  date_trunc('hour', c.checked_at) AS bucket_start,
  COUNT(*)::int AS total_checks,
  COUNT(*) FILTER (WHERE c.status = 'up')::int AS up_checks,
  COUNT(*) FILTER (WHERE c.status = 'down')::int AS down_checks,
  COUNT(*) FILTER (WHERE c.status = 'degraded')::int AS degraded_checks,
  COUNT(*) FILTER (WHERE c.status = 'maintenance')::int AS maintenance_checks,
  COUNT(*) FILTER (WHERE c.status = 'unknown')::int AS unknown_checks,
  ROUND(AVG(c.response_time_ms) FILTER (WHERE c.response_time_ms IS NOT NULL AND c.is_engine_error = false))::int AS avg_response_ms,
  ROUND(percentile_cont(0.95) WITHIN GROUP (ORDER BY c.response_time_ms)
    FILTER (WHERE c.response_time_ms IS NOT NULL AND c.is_engine_error = false))::int AS p95_response_ms,
  ROUND(COUNT(*) FILTER (WHERE c.status = 'down') * m.interval_seconds)::int AS downtime_seconds,
  ROUND(COUNT(*) FILTER (WHERE c.status = 'maintenance') * m.interval_seconds)::int AS maintenance_seconds
FROM monitor_checks c
JOIN monitors m ON m.id = c.monitor_id
WHERE c.checked_at >= NOW() - INTERVAL '3 days'
GROUP BY c.monitor_id, date_trunc('hour', c.checked_at), m.interval_seconds
ON CONFLICT (monitor_id, bucket_start) DO UPDATE SET
  total_checks = EXCLUDED.total_checks,
  up_checks = EXCLUDED.up_checks,
  down_checks = EXCLUDED.down_checks,
  degraded_checks = EXCLUDED.degraded_checks,
  maintenance_checks = EXCLUDED.maintenance_checks,
  unknown_checks = EXCLUDED.unknown_checks,
  avg_response_ms = EXCLUDED.avg_response_ms,
  p95_response_ms = EXCLUDED.p95_response_ms,
  downtime_seconds = EXCLUDED.downtime_seconds,
  maintenance_seconds = EXCLUDED.maintenance_seconds
`;

const DAY_SQL = `
INSERT INTO uptime_daily (
  monitor_id, bucket_date, total_checks, up_checks, down_checks, degraded_checks,
  maintenance_checks, avg_response_ms, p95_response_ms, downtime_seconds,
  maintenance_seconds, monitored_seconds
)
SELECT
  c.monitor_id,
  date_trunc('day', c.checked_at) AS bucket_date,
  COUNT(*)::int AS total_checks,
  COUNT(*) FILTER (WHERE c.status = 'up')::int AS up_checks,
  COUNT(*) FILTER (WHERE c.status = 'down')::int AS down_checks,
  COUNT(*) FILTER (WHERE c.status = 'degraded')::int AS degraded_checks,
  COUNT(*) FILTER (WHERE c.status = 'maintenance')::int AS maintenance_checks,
  ROUND(AVG(c.response_time_ms) FILTER (WHERE c.response_time_ms IS NOT NULL AND c.is_engine_error = false))::int AS avg_response_ms,
  ROUND(percentile_cont(0.95) WITHIN GROUP (ORDER BY c.response_time_ms)
    FILTER (WHERE c.response_time_ms IS NOT NULL AND c.is_engine_error = false))::int AS p95_response_ms,
  ROUND(COUNT(*) FILTER (WHERE c.status = 'down') * m.interval_seconds)::int AS downtime_seconds,
  ROUND(COUNT(*) FILTER (WHERE c.status = 'maintenance') * m.interval_seconds)::int AS maintenance_seconds,
  LEAST(86400, (COUNT(*) - COUNT(*) FILTER (WHERE c.status = 'maintenance')) * m.interval_seconds)::int AS monitored_seconds
FROM monitor_checks c
JOIN monitors m ON m.id = c.monitor_id
WHERE c.checked_at >= NOW() - INTERVAL '3 days'
GROUP BY c.monitor_id, date_trunc('day', c.checked_at), m.interval_seconds
ON CONFLICT (monitor_id, bucket_date) DO UPDATE SET
  total_checks = EXCLUDED.total_checks,
  up_checks = EXCLUDED.up_checks,
  down_checks = EXCLUDED.down_checks,
  degraded_checks = EXCLUDED.degraded_checks,
  maintenance_checks = EXCLUDED.maintenance_checks,
  avg_response_ms = EXCLUDED.avg_response_ms,
  p95_response_ms = EXCLUDED.p95_response_ms,
  downtime_seconds = EXCLUDED.downtime_seconds,
  maintenance_seconds = EXCLUDED.maintenance_seconds,
  monitored_seconds = EXCLUDED.monitored_seconds
`;

export async function rollupAggregates(): Promise<{ hourly: number; daily: number }> {
  const pool = getPool();
  const hourly = await pool.query(HOUR_SQL);
  const daily = await pool.query(DAY_SQL);

  // Incident counts are time-window facts and are maintained separately.
  await pool.query(
    `UPDATE uptime_daily d SET incident_count = 0
     WHERE d.bucket_date >= NOW() - INTERVAL '100 days'`,
  );
  await pool.query(
    `UPDATE uptime_daily d
     SET incident_count = sub.count
     FROM (
       SELECT monitor_id, date_trunc('day', started_at) AS day, COUNT(*)::int AS count
       FROM incidents
       WHERE started_at >= NOW() - INTERVAL '100 days'
       GROUP BY monitor_id, date_trunc('day', started_at)
     ) sub
     WHERE d.monitor_id = sub.monitor_id AND d.bucket_date = sub.day`,
  );

  return { hourly: hourly.rowCount ?? 0, daily: daily.rowCount ?? 0 };
}

export async function rollupRange(from: Date, to: Date): Promise<void> {
  const pool = getPool();
  await pool.query(
    `INSERT INTO uptime_hourly (
       monitor_id, bucket_start, total_checks, up_checks, down_checks, degraded_checks,
       maintenance_checks, unknown_checks, avg_response_ms, p95_response_ms,
       downtime_seconds, maintenance_seconds
     )
     SELECT c.monitor_id, date_trunc('hour', c.checked_at),
       COUNT(*)::int,
       COUNT(*) FILTER (WHERE c.status = 'up')::int,
       COUNT(*) FILTER (WHERE c.status = 'down')::int,
       COUNT(*) FILTER (WHERE c.status = 'degraded')::int,
       COUNT(*) FILTER (WHERE c.status = 'maintenance')::int,
       COUNT(*) FILTER (WHERE c.status = 'unknown')::int,
       ROUND(AVG(c.response_time_ms) FILTER (WHERE c.response_time_ms IS NOT NULL AND c.is_engine_error = false))::int,
       ROUND(percentile_cont(0.95) WITHIN GROUP (ORDER BY c.response_time_ms)
         FILTER (WHERE c.response_time_ms IS NOT NULL AND c.is_engine_error = false))::int,
       ROUND(COUNT(*) FILTER (WHERE c.status = 'down') * m.interval_seconds)::int,
       ROUND(COUNT(*) FILTER (WHERE c.status = 'maintenance') * m.interval_seconds)::int
     FROM monitor_checks c JOIN monitors m ON m.id = c.monitor_id
     WHERE c.checked_at >= $1 AND c.checked_at < $2
     GROUP BY c.monitor_id, date_trunc('hour', c.checked_at), m.interval_seconds
     ON CONFLICT (monitor_id, bucket_start) DO UPDATE SET
       total_checks = EXCLUDED.total_checks, up_checks = EXCLUDED.up_checks,
       down_checks = EXCLUDED.down_checks, degraded_checks = EXCLUDED.degraded_checks,
       maintenance_checks = EXCLUDED.maintenance_checks, unknown_checks = EXCLUDED.unknown_checks,
       avg_response_ms = EXCLUDED.avg_response_ms, p95_response_ms = EXCLUDED.p95_response_ms,
       downtime_seconds = EXCLUDED.downtime_seconds, maintenance_seconds = EXCLUDED.maintenance_seconds`,
    [from, to],
  );
  await pool.query(
    `INSERT INTO uptime_daily (
       monitor_id, bucket_date, total_checks, up_checks, down_checks, degraded_checks,
       maintenance_checks, avg_response_ms, p95_response_ms, downtime_seconds,
       maintenance_seconds, monitored_seconds
     )
     SELECT c.monitor_id, date_trunc('day', c.checked_at),
       COUNT(*)::int,
       COUNT(*) FILTER (WHERE c.status = 'up')::int,
       COUNT(*) FILTER (WHERE c.status = 'down')::int,
       COUNT(*) FILTER (WHERE c.status = 'degraded')::int,
       COUNT(*) FILTER (WHERE c.status = 'maintenance')::int,
       ROUND(AVG(c.response_time_ms) FILTER (WHERE c.response_time_ms IS NOT NULL AND c.is_engine_error = false))::int,
       ROUND(percentile_cont(0.95) WITHIN GROUP (ORDER BY c.response_time_ms)
         FILTER (WHERE c.response_time_ms IS NOT NULL AND c.is_engine_error = false))::int,
       ROUND(COUNT(*) FILTER (WHERE c.status = 'down') * m.interval_seconds)::int,
       ROUND(COUNT(*) FILTER (WHERE c.status = 'maintenance') * m.interval_seconds)::int,
       LEAST(86400, (COUNT(*) - COUNT(*) FILTER (WHERE c.status = 'maintenance')) * m.interval_seconds)::int
     FROM monitor_checks c JOIN monitors m ON m.id = c.monitor_id
     WHERE c.checked_at >= $1 AND c.checked_at < $2
     GROUP BY c.monitor_id, date_trunc('day', c.checked_at), m.interval_seconds
     ON CONFLICT (monitor_id, bucket_date) DO UPDATE SET
       total_checks = EXCLUDED.total_checks, up_checks = EXCLUDED.up_checks,
       down_checks = EXCLUDED.down_checks, degraded_checks = EXCLUDED.degraded_checks,
       maintenance_checks = EXCLUDED.maintenance_checks,
       avg_response_ms = EXCLUDED.avg_response_ms, p95_response_ms = EXCLUDED.p95_response_ms,
       downtime_seconds = EXCLUDED.downtime_seconds, maintenance_seconds = EXCLUDED.maintenance_seconds,
       monitored_seconds = EXCLUDED.monitored_seconds`,
    [from, to],
  );
}

export async function cleanupOldData(retentionDays: number): Promise<{ checks: number; jobs: number }> {
  const pool = getPool();
  const checks = await pool.query(
    `DELETE FROM monitor_checks WHERE checked_at < NOW() - ($1 || ' days')::interval`,
    [String(retentionDays)],
  );
  const jobs = await pool.query(
    `DELETE FROM jobs WHERE status IN ('done','failed') AND updated_at < NOW() - INTERVAL '7 days'`,
  );
  await pool.query(`DELETE FROM rate_limits WHERE expires_at < NOW() - INTERVAL '1 hour'`);
  return { checks: checks.rowCount ?? 0, jobs: jobs.rowCount ?? 0 };
}
