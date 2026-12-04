import { getDb } from "@/db";
import { maintenanceWindowMonitors, maintenanceWindows } from "@/db/schema";
import type { MaintenanceWindow } from "@/db/schema";
import { and, eq, inArray, lte, gte } from "drizzle-orm";

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;

function parseDays(rrule: string): number[] {
  const match = /BYDAY=([A-Z,]+)/i.exec(rrule);
  if (!match) return [];
  const map: Record<string, number> = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };
  return match[1]!
    .split(",")
    .map((d) => map[d.trim().toUpperCase()])
    .filter((n): n is number => n !== undefined);
}

/**
 * Evaluates one-time and simple recurring (DAILY/WEEKLY) maintenance windows.
 * Recurrence repeats at the same UTC clock time as the initial occurrence.
 */
export function isMaintenanceWindowActive(window: MaintenanceWindow, at: Date): boolean {
  if (!window.isActive) return false;
  const start = new Date(window.startsAt);
  const end = new Date(window.endsAt);
  const duration = end.getTime() - start.getTime();
  if (duration <= 0) return false;

  if (window.type === "once") {
    return at >= start && at <= end;
  }
  if (!window.rrule || at < start) return false;

  const freq = /FREQ=(DAILY|WEEKLY)/i.exec(window.rrule)?.[1]?.toUpperCase();
  const interval = Math.max(1, Number(/INTERVAL=(\d+)/i.exec(window.rrule)?.[1] ?? 1));
  if (freq === "DAILY") {
    const period = DAY_MS * interval;
    const elapsed = at.getTime() - start.getTime();
    const index = Math.floor(elapsed / period);
    for (let offset = -1; offset <= 0; offset++) {
      const occurrence = start.getTime() + (index + offset) * period;
      if (at.getTime() >= occurrence && at.getTime() <= occurrence + duration) return true;
    }
    return false;
  }
  if (freq === "WEEKLY") {
    const days = parseDays(window.rrule);
    const candidateDays = days.length > 0 ? days : [start.getUTCDay()];
    const timeOfDay = start.getTime() - Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate());
    const startOfWeek = Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate()) -
      ((start.getUTCDay() + 6) % 7) * DAY_MS;
    const period = WEEK_MS * interval;
    const weeksElapsed = Math.floor((at.getTime() - startOfWeek) / period);
    for (let weekOffset = -1; weekOffset <= 0; weekOffset++) {
      const weekStart = startOfWeek + (weeksElapsed + weekOffset) * period;
      for (const weekday of candidateDays) {
        const occurrence = weekStart + ((weekday + 6) % 7) * DAY_MS + timeOfDay;
        if (at.getTime() >= occurrence && at.getTime() <= occurrence + duration) return true;
      }
    }
    return false;
  }
  return false;
}

export type ActiveMaintenance = {
  windowId: string;
  name: string;
  suppressNotifications: boolean;
  monitorIds: string[];
};

export async function getActiveMaintenanceForMonitors(
  workspaceId: string,
  monitorIds: string[],
  at = new Date(),
): Promise<Map<string, ActiveMaintenance[]>> {
  const result = new Map<string, ActiveMaintenance[]>();
  if (monitorIds.length === 0) return result;
  const db = getDb();
  const rows = await db
    .select({ window: maintenanceWindows, monitorId: maintenanceWindowMonitors.monitorId })
    .from(maintenanceWindows)
    .innerJoin(
      maintenanceWindowMonitors,
      eq(maintenanceWindowMonitors.maintenanceWindowId, maintenanceWindows.id),
    )
    .where(
      and(
        eq(maintenanceWindows.workspaceId, workspaceId),
        eq(maintenanceWindows.isActive, true),
        inArray(maintenanceWindowMonitors.monitorId, monitorIds),
        lte(maintenanceWindows.startsAt, at),
      ),
    );
  for (const row of rows) {
    if (!isMaintenanceWindowActive(row.window, at)) continue;
    const list = result.get(row.monitorId) ?? [];
    if (!list.some((w) => w.windowId === row.window.id)) {
      list.push({
        windowId: row.window.id,
        name: row.window.name,
        suppressNotifications: row.window.suppressNotifications,
        monitorIds: [],
      });
    }
    result.set(row.monitorId, list);
  }
  return result;
}

export async function getActiveMaintenanceForMonitor(
  workspaceId: string,
  monitorId: string,
  at = new Date(),
): Promise<ActiveMaintenance | null> {
  const map = await getActiveMaintenanceForMonitors(workspaceId, [monitorId], at);
  return map.get(monitorId)?.[0] ?? null;
}

export async function getUpcomingMaintenance(workspaceId: string, at = new Date()) {
  const db = getDb();
  return db
    .select()
    .from(maintenanceWindows)
    .where(and(eq(maintenanceWindows.workspaceId, workspaceId), gte(maintenanceWindows.endsAt, at)))
    .limit(20);
}
