import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import { maintenanceWindowMonitors, maintenanceWindows, monitors } from "@/db/schema";
import { ApiError, apiError, apiOk, assertSameOrigin, parseJson, requireApiContext } from "@/lib/api";
import { auditFromApi } from "@/lib/audit";
import { isMaintenanceWindowActive } from "@/lib/maintenance";
import { maintenanceInputSchema } from "@/lib/validation";

export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    const ctx = await requireApiContext(req, "maintenance:read");
    const db = getDb();
    const rows = await db
      .select()
      .from(maintenanceWindows)
      .where(eq(maintenanceWindows.workspaceId, ctx.workspace.id))
      .orderBy(desc(maintenanceWindows.startsAt));
    const ids = rows.map((r) => r.id);
    const links = ids.length
      ? await db
          .select({ windowId: maintenanceWindowMonitors.maintenanceWindowId, monitorId: monitors.id, monitorName: monitors.name })
          .from(maintenanceWindowMonitors)
          .innerJoin(monitors, eq(maintenanceWindowMonitors.monitorId, monitors.id))
          .where(inArray(maintenanceWindowMonitors.maintenanceWindowId, ids))
      : [];
    const byWindow = new Map<string, Array<{ id: string; name: string }>>();
    for (const link of links) {
      const list = byWindow.get(link.windowId) ?? [];
      list.push({ id: link.monitorId, name: link.monitorName });
      byWindow.set(link.windowId, list);
    }
    return apiOk({
      windows: rows.map((window) => ({
        ...window,
        monitors: byWindow.get(window.id) ?? [],
        currentlyActive: isMaintenanceWindowActive(window, new Date()),
      })),
    });
  } catch (error) {
    return apiError(error);
  }
}

async function monitorIdsInWorkspace(workspaceId: string, ids: string[]): Promise<boolean> {
  const rows = await getDb()
    .select({ id: monitors.id })
    .from(monitors)
    .where(and(eq(monitors.workspaceId, workspaceId), inArray(monitors.id, ids)));
  return rows.length === ids.length;
}

export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const ctx = await requireApiContext(req, "maintenance:manage");
    const input = await parseJson(req, maintenanceInputSchema);
    if (!(await monitorIdsInWorkspace(ctx.workspace.id, input.monitorIds))) {
      throw new ApiError(400, "One or more monitors do not belong to this workspace", "invalid_monitors");
    }
    const db = getDb();
    const window = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(maintenanceWindows)
        .values({
          workspaceId: ctx.workspace.id,
          name: input.name,
          description: input.description || null,
          type: input.type,
          startsAt: new Date(input.startsAt),
          endsAt: new Date(input.endsAt),
          timezone: input.timezone,
          rrule: input.type === "recurring" ? input.rrule : null,
          suppressNotifications: input.suppressNotifications,
          isActive: input.isActive,
          createdBy: ctx.actorId,
        })
        .returning();
      await tx.insert(maintenanceWindowMonitors).values(
        input.monitorIds.map((monitorId) => ({ maintenanceWindowId: created.id, monitorId })),
      );
      return created;
    });
    await auditFromApi(ctx, req, {
      action: "maintenance.created",
      entityType: "maintenance_window",
      entityId: window.id,
      after: { name: window.name, startsAt: window.startsAt, endsAt: window.endsAt, monitorCount: input.monitorIds.length },
    });
    return apiOk({ window: { ...window, monitors: [] } }, { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}
