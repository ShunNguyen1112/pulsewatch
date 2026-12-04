import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { maintenanceWindowMonitors, maintenanceWindows, monitors } from "@/db/schema";
import { ApiError, apiError, apiOk, assertSameOrigin, parseJson, requireApiContext } from "@/lib/api";
import { auditFromApi } from "@/lib/audit";
import { isMaintenanceWindowActive } from "@/lib/maintenance";
import { maintenanceInputSchema } from "@/lib/validation";

export const runtime = "nodejs";
type Params = { params: Promise<{ id: string }> };

async function load(workspaceId: string, id: string) {
  const [row] = await getDb()
    .select()
    .from(maintenanceWindows)
    .where(and(eq(maintenanceWindows.id, id), eq(maintenanceWindows.workspaceId, workspaceId)))
    .limit(1);
  return row ?? null;
}

export async function PATCH(req: Request, { params }: Params) {
  try {
    assertSameOrigin(req);
    const ctx = await requireApiContext(req, "maintenance:manage");
    const { id } = await params;
    const existing = await load(ctx.workspace.id, id);
    if (!existing) throw new ApiError(404, "Maintenance window not found", "maintenance_not_found");
    const input = await parseJson(req, maintenanceInputSchema);
    const db = getDb();
    const validMonitors = await db
      .select({ id: monitors.id })
      .from(monitors)
      .where(and(eq(monitors.workspaceId, ctx.workspace.id)));
    const valid = new Set(validMonitors.map((m) => m.id));
    if (!input.monitorIds.every((m) => valid.has(m))) {
      throw new ApiError(400, "One or more monitors do not belong to this workspace", "invalid_monitors");
    }
    const updated = await db.transaction(async (tx) => {
      const [window] = await tx
        .update(maintenanceWindows)
        .set({
          name: input.name,
          description: input.description || null,
          type: input.type,
          startsAt: new Date(input.startsAt),
          endsAt: new Date(input.endsAt),
          timezone: input.timezone,
          rrule: input.type === "recurring" ? input.rrule : null,
          suppressNotifications: input.suppressNotifications,
          isActive: input.isActive,
          updatedAt: new Date(),
        })
        .where(eq(maintenanceWindows.id, id))
        .returning();
      await tx.delete(maintenanceWindowMonitors).where(eq(maintenanceWindowMonitors.maintenanceWindowId, id));
      await tx.insert(maintenanceWindowMonitors).values(
        input.monitorIds.map((monitorId) => ({ maintenanceWindowId: id, monitorId })),
      );
      return window;
    });
    await auditFromApi(ctx, req, {
      action: "maintenance.updated",
      entityType: "maintenance_window",
      entityId: id,
      before: { name: existing.name, startsAt: existing.startsAt, endsAt: existing.endsAt, isActive: existing.isActive },
      after: { name: updated.name, startsAt: updated.startsAt, endsAt: updated.endsAt, isActive: updated.isActive },
    });
    return apiOk({ window: updated });
  } catch (error) {
    return apiError(error);
  }
}

export async function DELETE(req: Request, { params }: Params) {
  try {
    assertSameOrigin(req);
    const ctx = await requireApiContext(req, "maintenance:manage");
    const { id } = await params;
    const existing = await load(ctx.workspace.id, id);
    if (!existing) throw new ApiError(404, "Maintenance window not found", "maintenance_not_found");
    await getDb().delete(maintenanceWindows).where(eq(maintenanceWindows.id, id));
    await auditFromApi(ctx, req, {
      action: "maintenance.deleted",
      entityType: "maintenance_window",
      entityId: id,
      before: { name: existing.name, startsAt: existing.startsAt, endsAt: existing.endsAt },
    });
    return apiOk({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}

export async function GET(req: Request, { params }: Params) {
  try {
    const ctx = await requireApiContext(req, "maintenance:read");
    const { id } = await params;
    const existing = await load(ctx.workspace.id, id);
    if (!existing) throw new ApiError(404, "Maintenance window not found", "maintenance_not_found");
    return apiOk({ window: { ...existing, currentlyActive: isMaintenanceWindowActive(existing, new Date()) } });
  } catch (error) {
    return apiError(error);
  }
}
