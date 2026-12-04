import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { monitorGroups, monitors, slaPolicies } from "@/db/schema";
import { ApiError, apiError, apiOk, assertSameOrigin, parseJson, requireApiContext } from "@/lib/api";
import { auditFromApi } from "@/lib/audit";
import { slaPolicyInputSchema } from "@/lib/validation";

export const runtime = "nodejs";
type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, { params }: Params) {
  try {
    assertSameOrigin(req);
    const ctx = await requireApiContext(req, "sla:manage");
    const { id } = await params;
    const db = getDb();
    const [existing] = await db
      .select()
      .from(slaPolicies)
      .where(and(eq(slaPolicies.id, id), eq(slaPolicies.workspaceId, ctx.workspace.id)))
      .limit(1);
    if (!existing) throw new ApiError(404, "SLA policy not found", "sla_not_found");
    const input = await parseJson(req, slaPolicyInputSchema);
    if (input.monitorId) {
      const [monitor] = await db
        .select({ id: monitors.id })
        .from(monitors)
        .where(and(eq(monitors.id, input.monitorId), eq(monitors.workspaceId, ctx.workspace.id)))
        .limit(1);
      if (!monitor) throw new ApiError(400, "Monitor not found in this workspace", "invalid_monitor");
    }
    if (input.monitorGroupId) {
      const [group] = await db
        .select({ id: monitorGroups.id })
        .from(monitorGroups)
        .where(and(eq(monitorGroups.id, input.monitorGroupId), eq(monitorGroups.workspaceId, ctx.workspace.id)))
        .limit(1);
      if (!group) throw new ApiError(400, "Monitor group not found in this workspace", "invalid_group");
    }
    const [policy] = await db
      .update(slaPolicies)
      .set({
        name: input.name,
        monitorId: input.monitorId ?? null,
        monitorGroupId: input.monitorGroupId ?? null,
        targetPercent: input.targetPercent.toFixed(3),
        period: input.period,
        excludedClassifications: input.excludedClassifications,
        isActive: input.isActive,
        updatedAt: new Date(),
      })
      .where(eq(slaPolicies.id, id))
      .returning();
    await auditFromApi(ctx, req, {
      action: "sla_policy.updated",
      entityType: "sla_policy",
      entityId: id,
      before: { name: existing.name, targetPercent: existing.targetPercent, period: existing.period },
      after: { name: policy.name, targetPercent: policy.targetPercent, period: policy.period },
    });
    return apiOk({ policy });
  } catch (error) {
    return apiError(error);
  }
}

export async function DELETE(req: Request, { params }: Params) {
  try {
    assertSameOrigin(req);
    const ctx = await requireApiContext(req, "sla:manage");
    const { id } = await params;
    const db = getDb();
    const [existing] = await db
      .select()
      .from(slaPolicies)
      .where(and(eq(slaPolicies.id, id), eq(slaPolicies.workspaceId, ctx.workspace.id)))
      .limit(1);
    if (!existing) throw new ApiError(404, "SLA policy not found", "sla_not_found");
    await db.delete(slaPolicies).where(eq(slaPolicies.id, id));
    await auditFromApi(ctx, req, {
      action: "sla_policy.deleted",
      entityType: "sla_policy",
      entityId: id,
      before: { name: existing.name },
    });
    return apiOk({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
