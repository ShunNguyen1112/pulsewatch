import { and, desc, eq, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { getDb, getPool } from "@/db";
import {
  incidents,
  maintenanceWindowMonitors,
  maintenanceWindows,
  monitorGroups,
  monitorTags,
  monitors,
  type MonitorStatus,
} from "@/db/schema";
import { apiError, apiOk, requireApiContext } from "@/lib/api";
import { getDailyBars } from "@/lib/stats";
import { encodeHistory, type DailyBar } from "@/lib/history";
import { isMaintenanceWindowActive } from "@/lib/maintenance";
import { queueStats } from "@/lib/queue";

export const runtime = "nodejs";

type DailyRow = {
  monitor_id: string;
  day: string;
  total_checks: number;
  up_checks: number;
  down_checks: number;
  degraded_checks: number;
  maintenance_checks: number;
  avg_response_ms: number | null;
  p95_response_ms: number | null;
  downtime_seconds: number;
  maintenance_seconds: number;
  monitored_seconds: number;
};

function pct(available: number, monitored: number): number | null {
  return monitored > 0 ? (available / monitored) * 100 : null;
}

export async function GET(req: Request) {
  try {
    const ctx = await requireApiContext(req, "workspace:read");
    const db = getDb();
    const workspaceId = ctx.workspace.id;

    const monitorRows = await db
      .select({ monitor: monitors, groupName: monitorGroups.name })
      .from(monitors)
      .leftJoin(monitorGroups, eq(monitors.groupId, monitorGroups.id))
      .where(and(eq(monitors.workspaceId, workspaceId), isNull(monitors.deletedAt)))
      .orderBy(desc(monitors.createdAt));

    const ids = monitorRows.map((r) => r.monitor.id);
    const tagRows = ids.length
      ? await db.select().from(monitorTags).where(inArray(monitorTags.monitorId, ids))
      : [];
    const tagsByMonitor = new Map<string, string[]>();
    for (const row of tagRows) {
      const list = tagsByMonitor.get(row.monitorId) ?? [];
      list.push(row.tag);
      tagsByMonitor.set(row.monitorId, list);
    }

    const dailyResult = ids.length
      ? await getPool().query<DailyRow>(
          `SELECT monitor_id,
                  to_char(date_trunc('day', bucket_date), 'YYYY-MM-DD') AS day,
                  total_checks, up_checks, down_checks, degraded_checks, maintenance_checks,
                  avg_response_ms, p95_response_ms, downtime_seconds, maintenance_seconds, monitored_seconds
           FROM uptime_daily
           WHERE monitor_id = ANY($1::uuid[]) AND bucket_date >= NOW() - INTERVAL '95 days'`,
          [ids],
        )
      : { rows: [] as DailyRow[] };

    const dailyByMonitor = new Map<string, DailyRow[]>();
    const dailyByDay = new Map<string, DailyRow[]>();
    for (const row of dailyResult.rows) {
      const list = dailyByMonitor.get(row.monitor_id) ?? [];
      list.push(row);
      dailyByMonitor.set(row.monitor_id, list);
      const dayList = dailyByDay.get(row.day) ?? [];
      dayList.push(row);
      dailyByDay.set(row.day, dayList);
    }

    const bars = await getDailyBars(ids, 90);
    const thirtyDaysAgo = Date.now() - 30 * 86_400_000;
    const thirtyDayStats = new Map<
      string,
      { uptime: number | null; response: number | null; downtime: number; checks: number; p95: number | null }
    >();
    for (const id of ids) {
      const rows = (dailyByMonitor.get(id) ?? []).filter(
        (r) => new Date(`${r.day}T00:00:00Z`).getTime() >= thirtyDaysAgo,
      );
      const monitored = rows.reduce((sum, r) => sum + Number(r.monitored_seconds), 0);
      const down = rows.reduce((sum, r) => sum + Number(r.downtime_seconds), 0);
      const checks = rows.reduce((sum, r) => sum + Number(r.total_checks), 0);
      const weightedResponse = rows.reduce(
        (sum, r) => sum + (r.avg_response_ms ? Number(r.avg_response_ms) * Number(r.total_checks) : 0),
        0,
      );
      const response = checks > 0 && weightedResponse > 0 ? Math.round(weightedResponse / checks) : null;
      const p95Rows = rows.filter((r) => r.p95_response_ms !== null);
      thirtyDayStats.set(id, {
        uptime: pct(monitored - down, monitored),
        response,
        downtime: down,
        checks,
        p95: p95Rows.length ? Math.max(...p95Rows.map((r) => Number(r.p95_response_ms))) : null,
      });
    }

    const list = monitorRows.map(({ monitor, groupName }) => {
      const stats = thirtyDayStats.get(monitor.id);
      const monitorBars: DailyBar[] = (bars.get(monitor.id) ?? []).map((bar) => {
        const row = dailyByMonitor.get(monitor.id)?.find((r) => r.day === bar.date);
        if (!row) return bar;
        const monitored = Number(row.monitored_seconds);
        const downtime = Number(row.downtime_seconds);
        const uptime = pct(Math.max(0, monitored - downtime), monitored);
        let status = bar.status;
        if (Number(row.down_checks) > 0) status = "down";
        else if (Number(row.degraded_checks) > 0) status = "degraded";
        else if (Number(row.maintenance_checks) > 0 && Number(row.total_checks) === Number(row.maintenance_checks)) status = "maintenance";
        else if (Number(row.total_checks) > 0) status = "up";
        return {
          ...bar,
          status,
          uptimePercent: uptime,
          downtimeSeconds: downtime,
          maintenanceSeconds: Number(row.maintenance_seconds),
          totalChecks: Number(row.total_checks),
        };
      });
      return {
        id: monitor.id,
        name: monitor.name,
        target: monitor.target,
        type: monitor.type,
        status: monitor.currentStatus,
        isPaused: monitor.isPaused,
        intervalSeconds: monitor.intervalSeconds,
        lastCheckedAt: monitor.lastCheckedAt,
        nextCheckAt: monitor.nextCheckAt,
        responseTimeMs: monitor.lastResponseTimeMs,
        uptimePercent: stats?.uptime ?? null,
        averageResponseMs: stats?.response ?? null,
        downtimeSeconds: stats?.downtime ?? 0,
        groupId: monitor.groupId,
        groupName: groupName ?? null,
        tags: tagsByMonitor.get(monitor.id) ?? [],
        sslExpiresAt: monitor.sslExpiresAt,
        domainExpiresAt: monitor.domainExpiresAt,
        history: encodeHistory(monitorBars),
      };
    });

    const counts: Record<MonitorStatus, number> = {
      up: 0,
      down: 0,
      degraded: 0,
      paused: 0,
      unknown: 0,
      maintenance: 0,
    };
    for (const monitor of monitorRows) counts[monitor.monitor.currentStatus]++;

    const thirtyDayRows = dailyResult.rows.filter((r) => new Date(`${r.day}T00:00:00Z`).getTime() >= thirtyDaysAgo);
    const monitored = thirtyDayRows.reduce((sum, r) => sum + Number(r.monitored_seconds), 0);
    const down = thirtyDayRows.reduce((sum, r) => sum + Number(r.downtime_seconds), 0);
    const maintenance = thirtyDayRows.reduce((sum, r) => sum + Number(r.maintenance_seconds), 0);
    const checks = thirtyDayRows.reduce((sum, r) => sum + Number(r.total_checks), 0);
    const weightedResponse = thirtyDayRows.reduce(
      (sum, r) => sum + (r.avg_response_ms ? Number(r.avg_response_ms) * Number(r.total_checks) : 0),
      0,
    );

    const uptimeSeries = [...dailyByDay.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-30)
      .map(([date, rows]) => {
        const m = rows.reduce((sum, r) => sum + Number(r.monitored_seconds), 0);
        const d = rows.reduce((sum, r) => sum + Number(r.downtime_seconds), 0);
        const c = rows.reduce((sum, r) => sum + Number(r.total_checks), 0);
        const wr = rows.reduce((sum, r) => sum + (r.avg_response_ms ? Number(r.avg_response_ms) * Number(r.total_checks) : 0), 0);
        return {
          date,
          uptime: pct(m - d, m),
          responseMs: c > 0 && wr > 0 ? Math.round(wr / c) : null,
          downtimeSeconds: d,
          checks: c,
        };
      });

    const incidentSeries = await getPool().query<{ day: string; count: string }>(
      `SELECT to_char(date_trunc('day', started_at), 'YYYY-MM-DD') AS day, COUNT(*) AS count
       FROM incidents
       WHERE workspace_id = $1 AND started_at >= NOW() - INTERVAL '30 days'
       GROUP BY 1 ORDER BY 1`,
      [workspaceId],
    );
    const incidentMap = new Map(incidentSeries.rows.map((r) => [r.day, Number(r.count)]));
    const incidentsOverTime = uptimeSeries.map((row) => ({ date: row.date, incidents: incidentMap.get(row.date) ?? 0 }));

    const [recentIncidents, workerRows, maintenanceRows, qStats] = await Promise.all([
      db
        .select({
          id: incidents.id,
          number: incidents.number,
          title: incidents.title,
          severity: incidents.severity,
          status: incidents.status,
          startedAt: incidents.startedAt,
          monitorName: monitors.name,
        })
        .from(incidents)
        .innerJoin(monitors, eq(incidents.monitorId, monitors.id))
        .where(eq(incidents.workspaceId, workspaceId))
        .orderBy(desc(incidents.startedAt))
        .limit(5),
      getPool().query<{ worker_id: string; kind: string; status: string; last_seen_at: Date; jobs_processed: number; version: string }>(
        `SELECT worker_id, kind, status, last_seen_at, jobs_processed, version FROM worker_heartbeats
         WHERE last_seen_at > NOW() - INTERVAL '2 minutes' ORDER BY last_seen_at DESC LIMIT 10`,
      ),
      db
        .select({ window: maintenanceWindows, monitorId: maintenanceWindowMonitors.monitorId })
        .from(maintenanceWindows)
        .leftJoin(
          maintenanceWindowMonitors,
          eq(maintenanceWindowMonitors.maintenanceWindowId, maintenanceWindows.id),
        )
        .where(
          and(
            eq(maintenanceWindows.workspaceId, workspaceId),
            eq(maintenanceWindows.isActive, true),
            lte(maintenanceWindows.startsAt, new Date()),
          ),
        ),
      queueStats(),
    ]);

    const activeMaintenance = new Map<string, { id: string; name: string; monitorIds: string[] }>();
    for (const row of maintenanceRows) {
      if (!isMaintenanceWindowActive(row.window, new Date())) continue;
      const existing = activeMaintenance.get(row.window.id) ?? {
        id: row.window.id,
        name: row.window.name,
        monitorIds: [],
      };
      if (row.monitorId) existing.monitorIds.push(row.monitorId);
      activeMaintenance.set(row.window.id, existing);
    }

    const workers = workerRows.rows.map((w) => ({
      workerId: w.worker_id,
      kind: w.kind,
      status: w.status,
      lastSeenAt: w.last_seen_at,
      jobsProcessed: Number(w.jobs_processed),
      version: w.version,
      healthy: new Date(w.last_seen_at).getTime() > Date.now() - 90_000,
    }));

    return apiOk({
      workspace: { id: ctx.workspace.id, name: ctx.workspace.name, timezone: ctx.workspace.timezone },
      summary: {
        totalMonitors: monitorRows.length,
        operational: counts.up,
        down: counts.down,
        degraded: counts.degraded,
        paused: counts.paused,
        maintenance: counts.maintenance,
        unknown: counts.unknown,
        overallUptime: pct(monitored - down, monitored),
        averageResponseMs: checks > 0 && weightedResponse > 0 ? Math.round(weightedResponse / checks) : null,
        totalDowntimeSeconds: down,
        maintenanceSeconds: maintenance,
        monitoredSeconds: monitored,
      },
      counts,
      monitors: list,
      charts: {
        uptimeSeries,
        incidentsOverTime,
        downtimeByService: list
          .filter((m) => m.downtimeSeconds > 0)
          .sort((a, b) => b.downtimeSeconds - a.downtimeSeconds)
          .slice(0, 10)
          .map((m) => ({ name: m.name, downtimeSeconds: m.downtimeSeconds })),
        availabilityByMonitor: list
          .map((m) => ({ name: m.name, uptime: m.uptimePercent, status: m.status }))
          .sort((a, b) => (a.uptime ?? 101) - (b.uptime ?? 101)),
      },
      recentIncidents,
      maintenance: [...activeMaintenance.values()],
      health: {
        workers,
        healthyWorkers: workers.filter((w) => w.healthy).length,
        queue: qStats,
      },
      updatedAt: new Date().toISOString(),
    });
  } catch (error) {
    return apiError(error);
  }
}
