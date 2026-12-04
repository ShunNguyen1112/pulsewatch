import { and, asc, eq, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { getDb, getPool } from "@/db";
import {
  incidents,
  monitorStatusHistory,
  monitors,
  slaPolicies,
  type DowntimeClassification,
  type Monitor,
  type MonitorStatus,
  type SlaPolicy,
} from "@/db/schema";
import type { DailyBar } from "@/lib/history";

export type MonitorStats = {
  monitorId: string;
  from: string;
  to: string;
  status: MonitorStatus;
  uptimePercent: number | null;
  actualDowntimeSeconds: number;
  monitoredSeconds: number;
  noDataSeconds: number;
  maintenanceSeconds: number;
  upSeconds: number;
  degradedSeconds: number;
  downSeconds: number;
  pausedSeconds: number;
  unknownSeconds: number;
  totalChecks: number;
  responseTime: {
    current: number | null;
    average: number | null;
    minimum: number | null;
    maximum: number | null;
    p95: number | null;
  };
  totalIncidents: number;
  mttrSeconds: number | null;
  mttdSeconds: number | null;
  mtbfSeconds: number | null;
  uptimeDurationSeconds: number | null;
  lastCheckedAt: string | null;
  nextCheckAt: string | null;
  sslExpiresAt: string | null;
  domainExpiresAt: string | null;
};

type StatusInterval = {
  status: MonitorStatus;
  start: Date;
  end: Date;
};

type Gap = { start: number; end: number };

function mergeGaps(gaps: Gap[]): Gap[] {
  if (gaps.length === 0) return [];
  const sorted = [...gaps].sort((a, b) => a.start - b.start);
  const merged: Gap[] = [{ ...sorted[0]! }];
  for (const gap of sorted.slice(1)) {
    const last = merged[merged.length - 1]!;
    if (gap.start <= last.end) last.end = Math.max(last.end, gap.end);
    else merged.push({ ...gap });
  }
  return merged;
}

function overlapMs(start: number, end: number, gap: Gap): number {
  return Math.max(0, Math.min(end, gap.end) - Math.max(start, gap.start));
}

function clipInterval(start: Date, end: Date | null, from: Date, to: Date): { start: number; end: number } | null {
  const s = Math.max(start.getTime(), from.getTime());
  const e = Math.min((end ?? to).getTime(), to.getTime());
  return e > s ? { start: s, end: e } : null;
}

export async function calculateMonitorStats(
  monitorId: string,
  from: Date,
  to: Date,
  options: { includeIncidents?: boolean } = {},
): Promise<MonitorStats | null> {
  const db = getDb();
  const [monitor] = await db.select().from(monitors).where(eq(monitors.id, monitorId)).limit(1);
  if (!monitor) return null;
  return calculateStatsForMonitor(monitor, from, to, options);
}

export async function calculateStatsForMonitor(
  monitor: Monitor,
  from: Date,
  to: Date,
  options: { includeIncidents?: boolean } = {},
): Promise<MonitorStats> {
  const db = getDb();
  const thresholdMs = Math.max(monitor.intervalSeconds * 2.5, 180) * 1000;

  const history = await db
    .select()
    .from(monitorStatusHistory)
    .where(
      and(
        eq(monitorStatusHistory.monitorId, monitor.id),
        lte(monitorStatusHistory.startedAt, to),
        or(isNull(monitorStatusHistory.endedAt), gte(monitorStatusHistory.endedAt, from)),
      ),
    )
    .orderBy(asc(monitorStatusHistory.startedAt));

  const intervals: StatusInterval[] = [];
  for (const row of history) {
    const clipped = clipInterval(new Date(row.startedAt), row.endedAt ? new Date(row.endedAt) : null, from, to);
    if (!clipped) continue;
    intervals.push({ status: row.status, start: new Date(clipped.start), end: new Date(clipped.end) });
  }

  const pool = getPool();
  const checkStatsResult = await pool.query<{
    total: string;
    first: Date | null;
    last: Date | null;
    avg: string | null;
    min: number | null;
    max: number | null;
    p95: string | null;
  }>(
    `SELECT
       COUNT(*) AS total,
       MIN(checked_at) AS first,
       MAX(checked_at) AS last,
       AVG(response_time_ms) FILTER (WHERE response_time_ms IS NOT NULL AND is_engine_error = false) AS avg,
       MIN(response_time_ms) FILTER (WHERE response_time_ms IS NOT NULL AND is_engine_error = false) AS min,
       MAX(response_time_ms) FILTER (WHERE response_time_ms IS NOT NULL AND is_engine_error = false) AS max,
       percentile_cont(0.95) WITHIN GROUP (ORDER BY response_time_ms)
         FILTER (WHERE response_time_ms IS NOT NULL AND is_engine_error = false) AS p95
     FROM monitor_checks
     WHERE monitor_id = $1 AND checked_at >= $2 AND checked_at <= $3`,
    [monitor.id, from, to],
  );
  const checkStats = checkStatsResult.rows[0];
  const totalChecks = Number(checkStats?.total ?? 0);
  const firstCheck = checkStats?.first ? new Date(checkStats.first) : null;
  const lastCheck = checkStats?.last ? new Date(checkStats.last) : null;

  const gapRows = await pool.query<{ checked_at: Date; prev: Date }>(
    `SELECT checked_at, prev FROM (
       SELECT checked_at, lag(checked_at) OVER (ORDER BY checked_at) AS prev
       FROM monitor_checks
       WHERE monitor_id = $1 AND checked_at >= $2 AND checked_at <= $3
     ) q
     WHERE prev IS NOT NULL AND checked_at - prev > ($4 || ' milliseconds')::interval`,
    [monitor.id, from, to, String(Math.round(thresholdMs))],
  );

  const rangeStart = from.getTime();
  const rangeEnd = to.getTime();
  const gaps: Gap[] = [];
  if (totalChecks === 0) {
    gaps.push({ start: rangeStart, end: rangeEnd });
  } else {
    const created = Math.max(rangeStart, new Date(monitor.createdAt).getTime());
    if (firstCheck && firstCheck.getTime() > created) {
      gaps.push({ start: created, end: Math.min(firstCheck.getTime(), rangeEnd) });
    }
    for (const row of gapRows.rows) {
      const previous = new Date(row.prev).getTime();
      const current = new Date(row.checked_at).getTime();
      const gapStart = Math.min(rangeEnd, previous + thresholdMs);
      if (current > gapStart) gaps.push({ start: gapStart, end: Math.min(current, rangeEnd) });
    }
    if (lastCheck) {
      const tailStart = lastCheck.getTime() + thresholdMs;
      if (tailStart < rangeEnd) gaps.push({ start: tailStart, end: rangeEnd });
    }
  }

  const mergedGaps = mergeGaps(gaps);
  const noDataMs = mergedGaps.reduce((total, gap) => total + (gap.end - gap.start), 0);
  const totalMs = Math.max(0, rangeEnd - rangeStart);

  const seconds: Record<MonitorStatus, number> = {
    up: 0,
    down: 0,
    degraded: 0,
    paused: 0,
    unknown: 0,
    maintenance: 0,
  };

  for (const interval of intervals) {
    const start = interval.start.getTime();
    const end = interval.end.getTime();
    const gapOverlap = mergedGaps.reduce((total, gap) => total + overlapMs(start, end, gap), 0);
    seconds[interval.status] += Math.max(0, end - start - gapOverlap) / 1000;
  }

  // Any part of the range not represented by a status interval is unknown data.
  const coveredMs = intervals.reduce((total, i) => total + (i.end.getTime() - i.start.getTime()), 0);
  const uncoveredMs = Math.max(0, totalMs - coveredMs - noDataMs);
  seconds.unknown += uncoveredMs / 1000;

  const monitoredMs =
    Math.max(0, totalMs - noDataMs - seconds.paused * 1000 - seconds.unknown * 1000 - seconds.maintenance * 1000);
  const availableSeconds = seconds.up + seconds.degraded;
  const uptimePercent = monitoredMs > 0 ? (availableSeconds / (monitoredMs / 1000)) * 100 : null;

  const currentOpen = intervals.find((i) => i.end.getTime() >= to.getTime());
  const status = monitor.currentStatus;
  const uptimeDurationSeconds =
    status === "up" || status === "degraded"
      ? Math.max(0, Math.round((Date.now() - new Date(monitor.statusChangedAt ?? monitor.createdAt).getTime()) / 1000))
      : null;

  let totalIncidents = 0;
  let mttrSeconds: number | null = null;
  let mttdSeconds: number | null = null;
  let mtbfSeconds: number | null = null;
  if (options.includeIncidents !== false) {
    const incidentResult = await pool.query<{ total: string; mttr: string | null; mttd: string | null }>(
      `SELECT COUNT(*) AS total,
              AVG(EXTRACT(EPOCH FROM (resolved_at - started_at))) FILTER (WHERE resolved_at IS NOT NULL) AS mttr,
              AVG(EXTRACT(EPOCH FROM (detected_at - started_at))) AS mttd
       FROM incidents
       WHERE monitor_id = $1 AND started_at >= $2 AND started_at <= $3`,
      [monitor.id, from, to],
    );
    totalIncidents = Number(incidentResult.rows[0]?.total ?? 0);
    mttrSeconds = incidentResult.rows[0]?.mttr ? Math.round(Number(incidentResult.rows[0].mttr)) : null;
    mttdSeconds = incidentResult.rows[0]?.mttd ? Math.round(Number(incidentResult.rows[0].mttd)) : null;
    mtbfSeconds = totalIncidents > 0 && uptimePercent !== null ? Math.round(monitoredMs / 1000 / totalIncidents) : null;
  }

  return {
    monitorId: monitor.id,
    from: from.toISOString(),
    to: to.toISOString(),
    status,
    uptimePercent,
    actualDowntimeSeconds: Math.round(seconds.down),
    monitoredSeconds: Math.round(monitoredMs / 1000),
    noDataSeconds: Math.round(noDataMs / 1000),
    maintenanceSeconds: Math.round(seconds.maintenance),
    upSeconds: Math.round(seconds.up),
    degradedSeconds: Math.round(seconds.degraded),
    downSeconds: Math.round(seconds.down),
    pausedSeconds: Math.round(seconds.paused),
    unknownSeconds: Math.round(seconds.unknown),
    totalChecks,
    responseTime: {
      current: monitor.lastResponseTimeMs,
      average: checkStats?.avg ? Math.round(Number(checkStats.avg)) : null,
      minimum: checkStats?.min !== null && checkStats?.min !== undefined ? Number(checkStats.min) : null,
      maximum: checkStats?.max !== null && checkStats?.max !== undefined ? Number(checkStats.max) : null,
      p95: checkStats?.p95 ? Math.round(Number(checkStats.p95)) : null,
    },
    totalIncidents,
    mttrSeconds,
    mttdSeconds,
    mtbfSeconds,
    uptimeDurationSeconds,
    lastCheckedAt: monitor.lastCheckedAt ? new Date(monitor.lastCheckedAt).toISOString() : null,
    nextCheckAt: monitor.nextCheckAt ? new Date(monitor.nextCheckAt).toISOString() : null,
    sslExpiresAt: monitor.sslExpiresAt ? new Date(monitor.sslExpiresAt).toISOString() : null,
    domainExpiresAt: monitor.domainExpiresAt ? new Date(monitor.domainExpiresAt).toISOString() : null,
  };
}

export type SlaEvaluation = {
  policy: Pick<
    SlaPolicy,
    "id" | "name" | "targetPercent" | "period" | "excludedClassifications" | "monitorId" | "monitorGroupId"
  >;
  monitorId: string;
  scope: "monitor" | "group";
  monitorCount: number;
  targetPercent: number;
  actualUptime: number | null;
  adjustedUptime: number | null;
  allowedDowntimeSeconds: number;
  actualDowntimeSeconds: number;
  excludedDowntimeSeconds: number;
  adjustedDowntimeSeconds: number;
  remainingBudgetSeconds: number;
  status: "passed" | "failed" | "insufficient_data";
  actualStatus: "passed" | "failed" | "insufficient_data";
  monitoredSeconds: number;
  noDataSeconds: number;
  maintenanceSeconds: number;
  incidents: number;
};

async function excludedSecondsForMonitor(
  monitorId: string,
  classifications: SlaPolicy["excludedClassifications"],
  from: Date,
  to: Date,
): Promise<number> {
  if (classifications.length === 0) return 0;
  const result = await getPool().query<{ secs: string | null }>(
    `SELECT COALESCE(SUM(EXTRACT(EPOCH FROM (
        LEAST(COALESCE(resolved_at, NOW()), $3) - GREATEST(started_at, $2)
      ))), 0) AS secs
     FROM incidents
     WHERE monitor_id = $1
       AND started_at < $3
       AND (resolved_at IS NULL OR resolved_at > $2)
       AND downtime_classification = ANY($4::downtime_classification[])`,
    [monitorId, from, to, classifications],
  );
  return Math.max(0, Math.round(Number(result.rows[0]?.secs ?? 0)));
}

export async function evaluateSla(policy: SlaPolicy, from: Date, to: Date): Promise<SlaEvaluation | null> {
  const db = getDb();
  let monitorIds: string[];
  if (policy.monitorId) {
    monitorIds = [policy.monitorId];
  } else if (policy.monitorGroupId) {
    const members = await db
      .select({ id: monitors.id })
      .from(monitors)
      .where(
        and(
          eq(monitors.workspaceId, policy.workspaceId),
          eq(monitors.groupId, policy.monitorGroupId),
          sql`${monitors.deletedAt} IS NULL`,
        ),
      );
    monitorIds = members.map((m) => m.id);
  } else {
    return null;
  }
  if (monitorIds.length === 0) return null;

  const target = Number(policy.targetPercent);
  let monitored = 0;
  let actualDowntime = 0;
  let excluded = 0;
  let noData = 0;
  let maintenance = 0;
  let incidents = 0;

  for (const monitorId of monitorIds) {
    const stats = await calculateMonitorStats(monitorId, from, to);
    if (!stats) continue;
    monitored += stats.monitoredSeconds;
    actualDowntime += stats.actualDowntimeSeconds;
    noData += stats.noDataSeconds;
    maintenance += stats.maintenanceSeconds;
    incidents += stats.totalIncidents;
    excluded += await excludedSecondsForMonitor(monitorId, policy.excludedClassifications, from, to);
  }

  const allowedDowntime = monitored * (1 - target / 100);
  const adjustedDowntime = Math.max(0, actualDowntime - excluded);
  const insufficient = monitored < 300;
  const actualUptime = monitored > 0 ? ((monitored - actualDowntime) / monitored) * 100 : null;
  const adjustedUptime = monitored > 0 ? ((monitored - adjustedDowntime) / monitored) * 100 : null;
  const status: SlaEvaluation["status"] = insufficient
    ? "insufficient_data"
    : adjustedUptime! >= target
      ? "passed"
      : "failed";
  const actualStatus: SlaEvaluation["actualStatus"] = insufficient
    ? "insufficient_data"
    : actualUptime! >= target
      ? "passed"
      : "failed";

  return {
    policy: {
      id: policy.id,
      name: policy.name,
      targetPercent: policy.targetPercent,
      period: policy.period,
      excludedClassifications: policy.excludedClassifications,
      monitorId: policy.monitorId,
      monitorGroupId: policy.monitorGroupId,
    },
    monitorId: policy.monitorId ?? policy.monitorGroupId!,
    scope: policy.monitorId ? "monitor" : "group",
    monitorCount: monitorIds.length,
    targetPercent: target,
    actualUptime,
    adjustedUptime,
    allowedDowntimeSeconds: Math.round(allowedDowntime),
    actualDowntimeSeconds: actualDowntime,
    excludedDowntimeSeconds: excluded,
    adjustedDowntimeSeconds: adjustedDowntime,
    remainingBudgetSeconds: Math.round(allowedDowntime - adjustedDowntime),
    status,
    actualStatus,
    monitoredSeconds: monitored,
    noDataSeconds: noData,
    maintenanceSeconds: maintenance,
    incidents,
  };
}

export async function getSlaEvaluations(workspaceId: string, from: Date, to: Date): Promise<SlaEvaluation[]> {
  const db = getDb();
  const policies = await db
    .select()
    .from(slaPolicies)
    .where(and(eq(slaPolicies.workspaceId, workspaceId), eq(slaPolicies.isActive, true)));
  const out: SlaEvaluation[] = [];
  for (const policy of policies) {
    if (!policy.monitorId) continue;
    const evaluation = await evaluateSla(policy, from, to);
    if (evaluation) out.push(evaluation);
  }
  return out;
}

export async function getDailyBars(monitorIds: string[], days = 90, end = new Date()): Promise<Map<string, DailyBar[]>> {
  const result = new Map<string, DailyBar[]>();
  if (monitorIds.length === 0) return result;
  const from = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate()) - (days - 1) * 86_400_000);
  const db = getDb();
  const rows = await db
    .select({
      monitorId: monitorStatusHistory.monitorId,
      status: monitorStatusHistory.status,
      startedAt: monitorStatusHistory.startedAt,
      endedAt: monitorStatusHistory.endedAt,
    })
    .from(monitorStatusHistory)
    .where(
      and(
        inArray(monitorStatusHistory.monitorId, monitorIds),
        lte(monitorStatusHistory.startedAt, end),
        or(isNull(monitorStatusHistory.endedAt), gte(monitorStatusHistory.endedAt, from)),
      ),
    );

  // Fall back to status history for daily severity. The uptime_daily rollup is
  // used by charts for numeric values; this keeps 90-day bars available even
  // before the first rollup run.
  const byMonitor = new Map<string, typeof rows>();
  for (const row of rows) {
    const list = byMonitor.get(row.monitorId) ?? [];
    list.push(row);
    byMonitor.set(row.monitorId, list);
  }

  for (const monitorId of monitorIds) {
    const list: DailyBar[] = [];
    const statuses = byMonitor.get(monitorId) ?? [];
    for (let i = 0; i < days; i++) {
      const dayStart = new Date(from.getTime() + i * 86_400_000);
      const dayEnd = new Date(dayStart.getTime() + 86_400_000);
      const overlapping = statuses.filter((s) => {
        const start = new Date(s.startedAt).getTime();
        const end = s.endedAt ? new Date(s.endedAt).getTime() : dayEnd.getTime();
        return start < dayEnd.getTime() && end > dayStart.getTime();
      });
      let status: DailyBar["status"] = "unknown";
      if (overlapping.some((s) => s.status === "down")) status = "down";
      else if (overlapping.some((s) => s.status === "degraded")) status = "degraded";
      else if (overlapping.some((s) => s.status === "up")) status = "up";
      else if (overlapping.some((s) => s.status === "maintenance")) status = "maintenance";
      list.push({
        date: dayStart.toISOString().slice(0, 10),
        status,
        uptimePercent: null,
        downtimeSeconds: 0,
        maintenanceSeconds: 0,
        totalChecks: 0,
      });
    }
    result.set(monitorId, list);
  }
  return result;
}

/** Current consecutive uptime duration across open status intervals. */
export async function getCurrentUptimeDuration(monitor: Monitor): Promise<number | null> {
  if (!["up", "degraded"].includes(monitor.currentStatus)) return null;
  return Math.max(0, Math.round((Date.now() - new Date(monitor.statusChangedAt ?? monitor.createdAt).getTime()) / 1000));
}

export async function getWorkspaceIncidentMetrics(workspaceId: string, from: Date, to: Date) {
  const result = await getPool().query<{
    total: string;
    resolved: string;
    mttr: string | null;
    mttd: string | null;
    downtime: string | null;
  }>(
    `SELECT COUNT(*) AS total,
            COUNT(*) FILTER (WHERE resolved_at IS NOT NULL) AS resolved,
            AVG(EXTRACT(EPOCH FROM (resolved_at - started_at))) FILTER (WHERE resolved_at IS NOT NULL) AS mttr,
            AVG(EXTRACT(EPOCH FROM (detected_at - started_at))) AS mttd,
            SUM(EXTRACT(EPOCH FROM (COALESCE(resolved_at, $3) - started_at))) AS downtime
     FROM incidents
     WHERE workspace_id = $1 AND started_at >= $2 AND started_at <= $3`,
    [workspaceId, from, to],
  );
  const row = result.rows[0];
  return {
    total: Number(row?.total ?? 0),
    resolved: Number(row?.resolved ?? 0),
    mttrSeconds: row?.mttr ? Math.round(Number(row.mttr)) : null,
    mttdSeconds: row?.mttd ? Math.round(Number(row.mttd)) : null,
    downtimeSeconds: row?.downtime ? Math.round(Number(row.downtime)) : null,
  };
}

export function excludedClassificationsFor(
  policy: Pick<SlaPolicy, "excludedClassifications">,
): DowntimeClassification[] {
  return policy.excludedClassifications;
}
