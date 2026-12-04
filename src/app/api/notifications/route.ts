import { and, count, desc, eq, type SQL } from "drizzle-orm";
import { getDb } from "@/db";
import { alertChannels, incidents, monitors, notificationLogs } from "@/db/schema";
import { apiError, apiOk, requireApiContext } from "@/lib/api";

export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    const ctx = await requireApiContext(req, "channels:read");
    const url = new URL(req.url);
    const page = Math.max(1, Number(url.searchParams.get("page") ?? 1));
    const pageSize = Math.min(200, Math.max(1, Number(url.searchParams.get("pageSize") ?? 25)));
    const status = url.searchParams.get("status");
    const event = url.searchParams.get("event");
    const conditions: SQL[] = [eq(notificationLogs.workspaceId, ctx.workspace.id)];
    if (status && ["pending", "sent", "failed", "suppressed"].includes(status)) {
      conditions.push(eq(notificationLogs.status, status as "sent"));
    }
    if (event) conditions.push(eq(notificationLogs.event, event as "monitor_down"));
    const db = getDb();
    const [rows, total] = await Promise.all([
      db
        .select({
          id: notificationLogs.id,
          event: notificationLogs.event,
          status: notificationLogs.status,
          recipient: notificationLogs.recipient,
          error: notificationLogs.error,
          sentAt: notificationLogs.sentAt,
          createdAt: notificationLogs.createdAt,
          channelName: alertChannels.name,
          channelType: alertChannels.type,
          monitorName: monitors.name,
          incidentNumber: incidents.number,
          incidentId: incidents.id,
        })
        .from(notificationLogs)
        .leftJoin(alertChannels, eq(notificationLogs.channelId, alertChannels.id))
        .leftJoin(monitors, eq(notificationLogs.monitorId, monitors.id))
        .leftJoin(incidents, eq(notificationLogs.incidentId, incidents.id))
        .where(and(...conditions))
        .orderBy(desc(notificationLogs.createdAt))
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      db.select({ value: count() }).from(notificationLogs).where(and(...conditions)),
    ]);
    return apiOk({
      notifications: rows,
      pagination: {
        page,
        pageSize,
        total: Number(total[0]?.value ?? 0),
        totalPages: Math.max(1, Math.ceil(Number(total[0]?.value ?? 0) / pageSize)),
      },
    });
  } catch (error) {
    return apiError(error);
  }
}
