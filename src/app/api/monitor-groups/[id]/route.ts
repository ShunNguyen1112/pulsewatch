import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { monitorGroups } from "@/db/schema";
import { ApiError, apiError, apiOk, assertSameOrigin, parseJson, requireApiContext } from "@/lib/api";
import { auditFromApi } from "@/lib/audit";
import { groupInputSchema } from "@/lib/validation";

export const runtime = "nodejs";
type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, { params }: Params) {
  try {
    assertSameOrigin(req);
    const ctx = await requireApiContext(req, "monitors:update");
    const { id } = await params;
    const db = getDb();
    const [existing] = await db
      .select()
      .from(monitorGroups)
      .where(and(eq(monitorGroups.id, id), eq(monitorGroups.workspaceId, ctx.workspace.id)))
      .limit(1);
    if (!existing) throw new ApiError(404, "Monitor group not found", "group_not_found");
    const input = await parseJson(req, groupInputSchema);
    const [group] = await db
      .update(monitorGroups)
      .set({ name: input.name, color: input.color })
      .where(eq(monitorGroups.id, id))
      .returning();
    await auditFromApi(ctx, req, {
      action: "monitor_group.updated",
      entityType: "monitor_group",
      entityId: id,
      before: { name: existing.name },
      after: { name: group.name },
    });
    return apiOk({ group });
  } catch (error) {
    return apiError(error);
  }
}

export async function DELETE(req: Request, { params }: Params) {
  try {
    assertSameOrigin(req);
    const ctx = await requireApiContext(req, "monitors:update");
    const { id } = await params;
    const db = getDb();
    const [existing] = await db
      .select()
      .from(monitorGroups)
      .where(and(eq(monitorGroups.id, id), eq(monitorGroups.workspaceId, ctx.workspace.id)))
      .limit(1);
    if (!existing) throw new ApiError(404, "Monitor group not found", "group_not_found");
    await db.delete(monitorGroups).where(eq(monitorGroups.id, id));
    await auditFromApi(ctx, req, {
      action: "monitor_group.deleted",
      entityType: "monitor_group",
      entityId: id,
      before: { name: existing.name },
    });
    return apiOk({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
