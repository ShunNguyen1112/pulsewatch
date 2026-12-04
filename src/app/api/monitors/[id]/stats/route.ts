import { and, eq, gte, lte, ne, or, isNull } from "drizzle-orm";
import { getDb, getPool } from "@/db";
import { incidents, monitors } from "@/db/schema";
import { ApiError, apiError, apiOk, requireApiContext } from "@/lib/api";
import { calculateMonitorStats } from "@/lib/stats";
import { resolvePeriod, type PeriodKey } from "@/lib/periods";

export const runtime = "nodejs";
type Params = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Params) {
  try {
    const ctx = await requireApiContext(req, "monitors:read");
    const { id } = await params;
    const db = getDb();
    const [monitor] = await db
      .select()
      .from(monitors)
      .where(and(eq(monitors.id, id), eq(monitors.workspaceId, ctx.workspace.id)))
      .limit(1);
    if (!monitor) throw new ApiError(404, "Monitor not found", "monitor_not_found");

    const url = new URL(req.url);
    const periodKey = (url.searchParams.get("period") ?? "30d") as PeriodKey;
    let range;
    try {
      range = resolvePeriod(periodKey, {
        from: url.searchParams.get("from") ?? undefined,
        to: url.searchParams.get("to") ?? undefined,
      });
    } catch {
      throw new ApiError(400, "Invalid date range", "invalid_date");
    }

    const stats = await calculateMonitorStats(id, range.from, range.to);
    if (!stats) throw new ApiError(404, "Monitor not found", "monitor_not_found");

    const hours = (range.to.getTime() - range.from.getTime()) / 3600_000;
    let chart: Array<Record<string, unknown>>;
    if (hours <= 72) {
      const checks = await getPool().query<{
        checked_at: Date;
        response_time_ms: number | null;
        status: string;
        http_status_code: number | null;
        error_type: string | null;
        is_engine_error: boolean;
      }>(
        `SELECT checked_at, response_time_ms, status, http_status_code, error_type, is_engine_error
         FROM monitor_checks
         WHERE monitor_id = $1 AND checked_at >= $2 AND checked_at <= $3
         ORDER BY checked_at ASC
         LIMIT 6000`,
        [id, range.from, range.to],
      );
      chart = checks.rows.map((row) => ({
        time: new Date(row.checked_at).toISOString(),
        responseTime: row.response_time_ms,
        status: row.status,
        httpStatusCode: row.http_status_code,
        errorType: row.error_type,
        isEngineError: row.is_engine_error,
      }));
    } else {
      const rows = await getPool().query<{
        bucket_start: Date;
        avg_response_ms: number | null;
        p95_response_ms: number | null;
        down_checks: number;
        total_checks: number;
      }>(
        `SELECT bucket_start, avg_response_ms, p95_response_ms, down_checks, total_checks
         FROM uptime_hourly
         WHERE monitor_id = $1 AND bucket_start >= $2 AND bucket_start <= $3
         ORDER BY bucket_start ASC
         LIMIT 3000`,
        [id, range.from, range.to],
      );
      chart = rows.rows.map((row) => ({
        time: new Date(row.bucket_start).toISOString(),
        responseTime: row.avg_response_ms,
        p95: row.p95_response_ms,
        status: Number(row.down_checks) > 0 ? "down" : "up",
        totalChecks: Number(row.total_checks),
      }));
    }

    const incidentRows = await db
      .select({
        id: incidents.id,
        number: incidents.number,
        title: incidents.title,
        status: incidents.status,
        severity: incidents.severity,
        startedAt: incidents.startedAt,
        detectedAt: incidents.detectedAt,
        resolvedAt: incidents.resolvedAt,
        durationSeconds: incidents.durationSeconds,
        rootCause: incidents.rootCause,
        errorType: incidents.errorType,
      })
      .from(incidents)
      .where(
        and(
          eq(incidents.monitorId, id),
          lte(incidents.startedAt, range.to),
          or(isNull(incidents.resolvedAt), gte(incidents.resolvedAt, range.from)),
        ),
      )
      .orderBy(incidents.startedAt);

    return apiOk({
      monitor: {
        id: monitor.id,
        name: monitor.name,
        type: monitor.type,
        currentStatus: monitor.currentStatus,
        intervalSeconds: monitor.intervalSeconds,
        responseTimeThresholdMs: monitor.responseTimeThresholdMs,
        sslExpiresAt: monitor.sslExpiresAt,
        domainExpiresAt: monitor.domainExpiresAt,
        timezone: ctx.workspace.timezone,
      },
      range: {
        key: range.key,
        label: range.label,
        from: range.from.toISOString(),
        to: range.to.toISOString(),
        granularity: range.granularity,
      },
      stats,
      chart,
      incidents: incidentRows,
    });
  } catch (error) {
    return apiError(error);
  }
}
