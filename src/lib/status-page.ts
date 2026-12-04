import crypto from "node:crypto";
import { and, desc, eq, gte, inArray, isNull, or } from "drizzle-orm";
import { getDb, getPool } from "@/db";
import {
  incidents,
  maintenanceWindowMonitors,
  maintenanceWindows,
  monitorGroups,
  monitors,
  statusPageIncidents,
  statusPageMonitors,
  statusPages,
} from "@/db/schema";
import { getDailyBars } from "@/lib/stats";
import { encodeHistory, type DailyBar } from "@/lib/history";
import { isMaintenanceWindowActive } from "@/lib/maintenance";
import { getEnv } from "@/lib/env";
import { timingSafeEqual } from "@/lib/crypto";

export function statusPageCookieName(pageId: string): string {
  return `pw_status_${pageId}`;
}

export function statusPageAccessToken(pageId: string, passwordHash: string | null): string {
  return crypto
    .createHmac("sha256", getEnv().AUTH_SECRET)
    .update(`${pageId}:${passwordHash ?? "public"}`)
    .digest("base64url");
}

export function hasStatusPageAccess(
  pageId: string,
  passwordHash: string | null,
  cookieValue: string | undefined,
): boolean {
  if (!cookieValue) return false;
  try {
    return timingSafeEqual(cookieValue, statusPageAccessToken(pageId, passwordHash));
  } catch {
    return false;
  }
}

export async function findStatusPage(slug: string) {
  const db = getDb();
  const [page] = await db.select().from(statusPages).where(eq(statusPages.slug, slug)).limit(1);
  return page ?? null;
}

export async function buildPublicStatusPage(slug: string) {
  const page = await findStatusPage(slug);
  if (!page) return null;
  const db = getDb();
  const links = await db
    .select({
      monitor: monitors,
      groupName: monitorGroups.name,
      displayName: statusPageMonitors.displayName,
      customGroup: statusPageMonitors.groupName,
      sortOrder: statusPageMonitors.sortOrder,
    })
    .from(statusPageMonitors)
    .innerJoin(monitors, eq(statusPageMonitors.monitorId, monitors.id))
    .leftJoin(monitorGroups, eq(monitors.groupId, monitorGroups.id))
    .where(and(eq(statusPageMonitors.statusPageId, page.id), isNull(monitors.deletedAt)))
    .orderBy(statusPageMonitors.sortOrder, monitors.name);

  const monitorIds = links.map((l) => l.monitor.id);
  const [bars, dailyRows, incidentRows, maintenanceRows] = await Promise.all([
    getDailyBars(monitorIds, 90),
    monitorIds.length
      ? getPool().query<{
          monitor_id: string;
          monitored_seconds: number;
          downtime_seconds: number;
          maintenance_seconds: number;
          down_checks: number;
          total_checks: number;
          day: string;
          avg_response_ms: number | null;
        }>(
          `SELECT monitor_id, monitored_seconds, downtime_seconds, maintenance_seconds, down_checks, total_checks,
                  to_char(date_trunc('day', bucket_date), 'YYYY-MM-DD') AS day, avg_response_ms
           FROM uptime_daily
           WHERE monitor_id = ANY($1::uuid[]) AND bucket_date >= NOW() - INTERVAL '95 days'`,
          [monitorIds],
        )
      : { rows: [] },
    monitorIds.length
      ? db
          .select({
            id: incidents.id,
            number: incidents.number,
            monitorId: incidents.monitorId,
            title: incidents.title,
            status: incidents.status,
            severity: incidents.severity,
            startedAt: incidents.startedAt,
            resolvedAt: incidents.resolvedAt,
            durationSeconds: incidents.durationSeconds,
            isPublic: incidents.isPublic,
            monitorName: monitors.name,
          })
          .from(incidents)
          .innerJoin(monitors, eq(incidents.monitorId, monitors.id))
          .where(
            and(
              eq(incidents.workspaceId, page.workspaceId),
              inArray(incidents.monitorId, monitorIds),
              eq(incidents.isPublic, true),
              gte(incidents.startedAt, new Date(Date.now() - 30 * 86_400_000)),
            ),
          )
          .orderBy(desc(incidents.startedAt))
          .limit(25)
      : [],
    monitorIds.length
      ? db
          .select({ window: maintenanceWindows, monitorId: maintenanceWindowMonitors.monitorId })
          .from(maintenanceWindows)
          .innerJoin(
            maintenanceWindowMonitors,
            eq(maintenanceWindowMonitors.maintenanceWindowId, maintenanceWindows.id),
          )
          .where(
            and(
              eq(maintenanceWindows.workspaceId, page.workspaceId),
              eq(maintenanceWindows.isActive, true),
              inArray(maintenanceWindowMonitors.monitorId, monitorIds),
              gte(maintenanceWindows.endsAt, new Date(Date.now() - 86_400_000)),
            ),
          )
      : [],
  ]);

  const dailyByMonitor = new Map<string, typeof dailyRows.rows>();
  for (const row of dailyRows.rows) {
    const list = dailyByMonitor.get(row.monitor_id) ?? [];
    list.push(row);
    dailyByMonitor.set(row.monitor_id, list);
  }

  const services = links.map(({ monitor, groupName, displayName, customGroup }) => {
    const rows = dailyByMonitor.get(monitor.id) ?? [];
    const monitored = rows.reduce((sum, r) => sum + Number(r.monitored_seconds), 0);
    const down = rows.reduce((sum, r) => sum + Number(r.downtime_seconds), 0);
    const monitorBars: DailyBar[] = (bars.get(monitor.id) ?? []).map((bar) => {
      const row = rows.find((r) => r.day === bar.date);
      if (!row) return bar;
      const m = Number(row.monitored_seconds);
      const d = Number(row.downtime_seconds);
      let status = bar.status;
      if (Number(row.down_checks) > 0) status = "down";
      else if (Number(row.total_checks) > 0) status = "up";
      return {
        ...bar,
        status,
        uptimePercent: m > 0 ? ((m - d) / m) * 100 : null,
        downtimeSeconds: d,
        maintenanceSeconds: Number(row.maintenance_seconds),
        totalChecks: Number(row.total_checks),
      };
    });
    return {
      id: monitor.id,
      name: displayName || monitor.name,
      group: customGroup || groupName || "Services",
      status: monitor.currentStatus,
      uptimePercent: monitored > 0 ? ((monitored - down) / monitored) * 100 : null,
      responseTimeMs: monitor.lastResponseTimeMs,
      lastCheckedAt: monitor.lastCheckedAt,
      history: encodeHistory(monitorBars),
    };
  });

  const totalMonitored = dailyRows.rows.reduce((sum, r) => sum + Number(r.monitored_seconds), 0);
  const totalDown = dailyRows.rows.reduce((sum, r) => sum + Number(r.downtime_seconds), 0);
  const downCount = services.filter((s) => s.status === "down").length;
  const degradedCount = services.filter((s) => s.status === "degraded").length;
  const maintenanceOnly =
    services.length > 0 && services.every((s) => s.status === "maintenance" || s.status === "paused");

  let overall: "operational" | "partial_outage" | "major_outage" | "degraded" | "maintenance" = "operational";
  if (downCount > 0) overall = downCount / Math.max(1, services.length) >= 0.5 || downCount >= 3 ? "major_outage" : "partial_outage";
  else if (maintenanceOnly) overall = "maintenance";
  else if (degradedCount > 0) overall = "degraded";

  const activeMaintenance = new Map<string, { id: string; name: string; description: string | null; startsAt: Date; endsAt: Date; monitorIds: string[] }>();
  for (const row of maintenanceRows) {
    if (!isMaintenanceWindowActive(row.window, new Date()) && new Date(row.window.startsAt) < new Date()) continue;
    const existing = activeMaintenance.get(row.window.id) ?? {
      id: row.window.id,
      name: row.window.name,
      description: row.window.description,
      startsAt: row.window.startsAt,
      endsAt: row.window.endsAt,
      monitorIds: [],
    };
    existing.monitorIds.push(row.monitorId);
    activeMaintenance.set(row.window.id, existing);
  }

  const visibleIncidents = incidentRows as Array<{
    id: string;
    number: number;
    monitorId: string;
    title: string;
    status: string;
    severity: string;
    startedAt: Date;
    resolvedAt: Date | null;
    durationSeconds: number | null;
    isPublic: boolean;
    monitorName: string;
  }>;

  let updates: Array<{ id: string; incidentId: string; title: string; body: string; status: string; publishedAt: Date }> = [];
  if (visibleIncidents.length > 0) {
    updates = await db
      .select({
        id: statusPageIncidents.id,
        incidentId: statusPageIncidents.incidentId,
        title: statusPageIncidents.title,
        body: statusPageIncidents.body,
        status: statusPageIncidents.status,
        publishedAt: statusPageIncidents.publishedAt,
      })
      .from(statusPageIncidents)
      .where(
        and(
          eq(statusPageIncidents.statusPageId, page.id),
          eq(statusPageIncidents.isPublished, true),
          inArray(statusPageIncidents.incidentId, visibleIncidents.map((i) => i.id)),
        ),
      )
      .orderBy(desc(statusPageIncidents.publishedAt));
  }

  return {
    page: {
      id: page.id,
      name: page.name,
      slug: page.slug,
      description: page.description,
      logoUrl: page.logoUrl,
      brandColor: page.brandColor,
      visibility: page.visibility,
      isPublished: page.isPublished,
      hasPassword: Boolean(page.passwordHash),
    },
    overall,
    services,
    groups: [...new Set(services.map((s) => s.group))],
    uptimePercent: totalMonitored > 0 ? ((totalMonitored - totalDown) / totalMonitored) * 100 : null,
    incidents: visibleIncidents.map((incident) => ({
      id: incident.id,
      number: incident.number,
      title: incident.title,
      status: incident.status,
      severity: incident.severity,
      startedAt: incident.startedAt,
      resolvedAt: incident.resolvedAt,
      durationSeconds: incident.durationSeconds,
      monitorName: services.find((s) => s.id === incident.monitorId)?.name ?? "Service",
      updates: updates.filter((u) => u.incidentId === incident.id),
    })),
    maintenance: [...activeMaintenance.values()],
    updatedAt: new Date().toISOString(),
  };
}
