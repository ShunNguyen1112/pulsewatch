import { and, eq, inArray, isNull } from "drizzle-orm";
import { getDb, getPool } from "@/db";
import { incidents, monitors, slaPolicies, type Monitor, type SlaPolicy } from "@/db/schema";
import { calculateStatsForMonitor, evaluateSla, type MonitorStats, type SlaEvaluation } from "@/lib/stats";
import { resolvePeriod, type PeriodKey } from "@/lib/periods";
import { formatMs } from "@/lib/utils";

export type ReportMonitorRow = {
  id: string;
  name: string;
  type: string;
  status: string;
  uptimePercent: number | null;
  adjustedUptime: number | null;
  targetPercent: number | null;
  downtimeSeconds: number;
  maintenanceSeconds: number;
  noDataSeconds: number;
  monitoredSeconds: number;
  incidents: number;
  mttrSeconds: number | null;
  mttdSeconds: number | null;
  mtbfSeconds: number | null;
  averageResponseMs: number | null;
  p95ResponseMs: number | null;
  slaStatus: SlaEvaluation["status"] | null;
  allowedDowntimeSeconds: number | null;
  remainingBudgetSeconds: number | null;
};

export type ReportData = {
  range: { from: string; to: string; label: string; period: PeriodKey };
  summary: {
    monitors: number;
    actualUptime: number | null;
    adjustedUptime: number | null;
    totalDowntimeSeconds: number;
    maintenanceSeconds: number;
    noDataSeconds: number;
    monitoredSeconds: number;
    incidents: number;
    mttrSeconds: number | null;
    mttdSeconds: number | null;
    mtbfSeconds: number | null;
    averageResponseMs: number | null;
    p95ResponseMs: number | null;
    slaComplianceRate: number | null;
    slaPassed: number;
    slaFailed: number;
    insufficientData: number;
  };
  monitors: ReportMonitorRow[];
  sla: SlaEvaluation[];
  downtimeByClassification: Array<{ classification: string; seconds: number; incidents: number }>;
  daily: Array<{ date: string; uptime: number | null; downtimeSeconds: number; responseMs: number | null; incidents: number }>;
  generatedAt: string;
};

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let index = 0;
  async function worker() {
    while (index < items.length) {
      const current = index++;
      results[current] = await fn(items[current]!);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

function weightedAverage(values: Array<{ value: number; weight: number }>): number | null {
  const totalWeight = values.reduce((sum, v) => sum + v.weight, 0);
  if (totalWeight === 0) return null;
  return values.reduce((sum, v) => sum + v.value * v.weight, 0) / totalWeight;
}

export async function buildReport(input: {
  workspaceId: string;
  period: PeriodKey;
  from?: string;
  to?: string;
  monitorId?: string;
  limit?: number;
}): Promise<ReportData> {
  const range = resolvePeriod(input.period, { from: input.from, to: input.to });
  const db = getDb();
  const conditions = [eq(monitors.workspaceId, input.workspaceId), isNull(monitors.deletedAt)];
  if (input.monitorId) conditions.push(eq(monitors.id, input.monitorId));
  const max = input.limit ?? 200;
  const monitorRows = await db.select().from(monitors).where(and(...conditions)).limit(max);

  const stats: MonitorStats[] = await mapLimit(monitorRows, 4, (monitor) =>
    calculateStatsForMonitor(monitor, range.from, range.to),
  );

  const policies = await db
    .select()
    .from(slaPolicies)
    .where(and(eq(slaPolicies.workspaceId, input.workspaceId), eq(slaPolicies.isActive, true)));
  const policyByMonitor = new Map<string, SlaPolicy>();
  for (const policy of policies) {
    if (policy.monitorId) policyByMonitor.set(policy.monitorId, policy);
  }

  const sla: SlaEvaluation[] = [];
  for (const policy of policies) {
    if (policy.monitorId && !monitorRows.some((m) => m.id === policy.monitorId)) continue;
    const evaluation = await evaluateSla(policy, range.from, range.to);
    if (evaluation) sla.push(evaluation);
  }
  const slaByMonitor = new Map(
    sla.filter((evaluation) => evaluation.scope === "monitor").map((evaluation) => [evaluation.monitorId, evaluation]),
  );

  const monitorResult: ReportMonitorRow[] = monitorRows.map((monitor, index) => {
    const s = stats[index]!;
    const evaluation = slaByMonitor.get(monitor.id);
    return {
      id: monitor.id,
      name: monitor.name,
      type: monitor.type,
      status: monitor.currentStatus,
      uptimePercent: s.uptimePercent,
      adjustedUptime: evaluation?.adjustedUptime ?? s.uptimePercent,
      targetPercent: evaluation?.targetPercent ?? null,
      downtimeSeconds: s.actualDowntimeSeconds,
      maintenanceSeconds: s.maintenanceSeconds,
      noDataSeconds: s.noDataSeconds,
      monitoredSeconds: s.monitoredSeconds,
      incidents: s.totalIncidents,
      mttrSeconds: s.mttrSeconds,
      mttdSeconds: s.mttdSeconds,
      mtbfSeconds: s.mtbfSeconds,
      averageResponseMs: s.responseTime.average,
      p95ResponseMs: s.responseTime.p95,
      slaStatus: evaluation?.status ?? null,
      allowedDowntimeSeconds: evaluation?.allowedDowntimeSeconds ?? null,
      remainingBudgetSeconds: evaluation?.remainingBudgetSeconds ?? null,
    };
  });

  const monitored = stats.reduce((sum, s) => sum + s.monitoredSeconds, 0);
  const downtime = stats.reduce((sum, s) => sum + s.actualDowntimeSeconds, 0);
  const maintenance = stats.reduce((sum, s) => sum + s.maintenanceSeconds, 0);
  const noData = stats.reduce((sum, s) => sum + s.noDataSeconds, 0);
  const incidentsCount = stats.reduce((sum, s) => sum + s.totalIncidents, 0);
  const actualUptime = monitored > 0 ? ((monitored - downtime) / monitored) * 100 : null;

  const mttr = weightedAverage(
    stats.filter((s) => s.mttrSeconds !== null).map((s) => ({ value: s.mttrSeconds!, weight: s.totalIncidents })),
  );
  const mttd = weightedAverage(
    stats.filter((s) => s.mttdSeconds !== null).map((s) => ({ value: s.mttdSeconds!, weight: s.totalIncidents })),
  );
  const responseResult = await getPool().query<{ avg_ms: string | null; p95_ms: string | null }>(
    `SELECT ROUND(AVG(c.response_time_ms)) AS avg_ms,
            ROUND(percentile_cont(0.95) WITHIN GROUP (ORDER BY c.response_time_ms)) AS p95_ms
     FROM monitor_checks c
     JOIN monitors m ON m.id = c.monitor_id
     WHERE m.workspace_id = $1
       AND c.checked_at >= $2 AND c.checked_at <= $3
       AND c.is_engine_error = false
       AND c.response_time_ms IS NOT NULL
       AND ($4::uuid IS NULL OR c.monitor_id = $4)`,
    [input.workspaceId, range.from, range.to, input.monitorId ?? null],
  );
  const avgResponse = responseResult.rows[0]?.avg_ms ? Math.round(Number(responseResult.rows[0].avg_ms)) : null;
  const p95 = responseResult.rows[0]?.p95_ms ? Math.round(Number(responseResult.rows[0].p95_ms)) : null;

  const passed = sla.filter((s) => s.status === "passed").length;
  const failed = sla.filter((s) => s.status === "failed").length;
  const insufficient = sla.filter((s) => s.status === "insufficient_data").length;
  const compliance = passed + failed > 0 ? (passed / (passed + failed)) * 100 : null;
  const adjustedDowntime = stats.reduce((sum, s) => {
    const evaluation = slaByMonitor.get(s.monitorId);
    return sum + (evaluation ? evaluation.adjustedDowntimeSeconds : s.actualDowntimeSeconds);
  }, 0);
  const groupExcluded = sla
    .filter((evaluation) => evaluation.scope === "group")
    .reduce((sum, evaluation) => sum + evaluation.excludedDowntimeSeconds, 0);
  const totalAdjustedDowntime = Math.max(0, adjustedDowntime - groupExcluded);
  const adjustedUptime = monitored > 0 ? ((monitored - totalAdjustedDowntime) / monitored) * 100 : actualUptime;

  const classificationResult = await getPool().query<{ classification: string; seconds: string; incidents: string }>(
    `SELECT downtime_classification AS classification,
            COALESCE(SUM(EXTRACT(EPOCH FROM (LEAST(COALESCE(resolved_at,NOW()),$3) - GREATEST(started_at,$2)))),0) AS seconds,
            COUNT(*) AS incidents
     FROM incidents
     WHERE workspace_id = $1 AND started_at < $3 AND (resolved_at IS NULL OR resolved_at > $2)
     GROUP BY downtime_classification
     ORDER BY seconds DESC`,
    [input.workspaceId, range.from, range.to],
  );

  const dailyResult = await getPool().query<{
    day: string;
    monitored_seconds: number;
    downtime_seconds: number;
    total_checks: number;
    avg_sum: number;
  }>(
    `SELECT to_char(date_trunc('day', d.bucket_date), 'YYYY-MM-DD') AS day,
            SUM(d.monitored_seconds)::int AS monitored_seconds,
            SUM(d.downtime_seconds)::int AS downtime_seconds,
            SUM(d.total_checks)::int AS total_checks,
            SUM(COALESCE(d.avg_response_ms,0) * d.total_checks)::bigint AS avg_sum
     FROM uptime_daily d
     JOIN monitors m ON m.id = d.monitor_id
     WHERE m.workspace_id = $1 AND d.bucket_date >= $2 AND d.bucket_date <= $3
     GROUP BY 1 ORDER BY 1`,
    [input.workspaceId, range.from, range.to],
  );
  const incidentDaily = await getPool().query<{ day: string; count: string }>(
    `SELECT to_char(date_trunc('day', started_at), 'YYYY-MM-DD') AS day, COUNT(*) AS count
     FROM incidents WHERE workspace_id = $1 AND started_at >= $2 AND started_at <= $3
     GROUP BY 1`,
    [input.workspaceId, range.from, range.to],
  );
  const incidentMap = new Map(incidentDaily.rows.map((r) => [r.day, Number(r.count)]));

  return {
    range: { from: range.from.toISOString(), to: range.to.toISOString(), label: range.label, period: input.period },
    summary: {
      monitors: monitorRows.length,
      actualUptime,
      adjustedUptime,
      totalDowntimeSeconds: downtime,
      maintenanceSeconds: maintenance,
      noDataSeconds: noData,
      monitoredSeconds: monitored,
      incidents: incidentsCount,
      mttrSeconds: mttr !== null ? Math.round(mttr) : null,
      mttdSeconds: mttd !== null ? Math.round(mttd) : null,
      mtbfSeconds: incidentsCount > 0 && monitored > 0 ? Math.round(monitored / incidentsCount) : null,
      averageResponseMs: avgResponse !== null ? Math.round(avgResponse) : null,
      p95ResponseMs: p95,
      slaComplianceRate: compliance,
      slaPassed: passed,
      slaFailed: failed,
      insufficientData: insufficient,
    },
    monitors: monitorResult,
    sla,
    downtimeByClassification: classificationResult.rows.map((r) => ({
      classification: r.classification,
      seconds: Math.round(Number(r.seconds)),
      incidents: Number(r.incidents),
    })),
    daily: dailyResult.rows.map((r) => ({
      date: r.day,
      uptime:
        Number(r.monitored_seconds) > 0
          ? ((Number(r.monitored_seconds) - Number(r.downtime_seconds)) / Number(r.monitored_seconds)) * 100
          : null,
      downtimeSeconds: Number(r.downtime_seconds),
      responseMs: Number(r.total_checks) > 0 ? Math.round(Number(r.avg_sum) / Number(r.total_checks)) : null,
      incidents: incidentMap.get(r.day) ?? 0,
    })),
    generatedAt: new Date().toISOString(),
  };
}
