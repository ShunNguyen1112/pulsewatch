import { getPool } from "@/db";

export type RateLimitResult = {
  allowed: boolean;
  remaining: number;
  limit: number;
  retryAfterSeconds: number;
};

/**
 * Fixed-window rate limiter backed by PostgreSQL. It works across web replicas
 * and workers without introducing Redis into the deployment.
 */
export async function rateLimit(key: string, limit: number, windowSeconds: number): Promise<RateLimitResult> {
  const now = new Date();
  const expires = new Date(now.getTime() + windowSeconds * 1000);
  const safeKey = key.slice(0, 300);
  const pool = getPool();
  const result = await pool.query<{ count: number; expires_at: Date }>(
    `INSERT INTO rate_limits (key, window_start, count, expires_at)
     VALUES ($1, $2, 1, $3)
     ON CONFLICT (key) DO UPDATE
       SET count = CASE WHEN rate_limits.expires_at <= NOW() THEN 1 ELSE rate_limits.count + 1 END,
           window_start = CASE WHEN rate_limits.expires_at <= NOW() THEN NOW() ELSE rate_limits.window_start END,
           expires_at = CASE WHEN rate_limits.expires_at <= NOW() THEN $3 ELSE rate_limits.expires_at END
     RETURNING count, expires_at`,
    [safeKey, now, expires],
  );
  const row = result.rows[0];
  const count = Number(row?.count ?? 1);
  const expiresAt = row?.expires_at ? new Date(row.expires_at) : expires;
  return {
    allowed: count <= limit,
    remaining: Math.max(0, limit - count),
    limit,
    retryAfterSeconds: Math.max(1, Math.ceil((expiresAt.getTime() - now.getTime()) / 1000)),
  };
}

export async function cleanupRateLimits(): Promise<void> {
  await getPool().query("DELETE FROM rate_limits WHERE expires_at < NOW() - INTERVAL '1 hour'");
}
