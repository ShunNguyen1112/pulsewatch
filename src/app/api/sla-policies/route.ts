import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { monitorGroups, monitors, slaPolicies } from "@/db/schema";
import { ApiError, apiError, apiOk, assertSameOrigin, parseJson, requireApiContext } from "@/lib/api";
import { auditFromApi } from "@/lib/audit";
import { slaPolicyInputSchema } from "@/lib/validation";

export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    const ctx = await requireApiContext(req, "reports:read");
    const db = getDb();
    const rows = await db
      .select({ policy: slaPolicies, monitorName: monitors.name, groupName: monitorGroups.name })
      .from(slaPolicies)
      .leftJoin(monitors, eq(slaPolicies.monitorId, monitors.id))
      .leftJoin(monitorGroups, eq(slaPolicies.monitorGroupId, monitorGroups.id))
      .where(eq(slaPolicies.workspaceId, ctx.workspace.id))
      .orderBy(slaPolicies.createdAt);
    return apiOk({
      policies: rows.map((r) => ({ ...r.policy, monitorName: r.monitorName, groupName: r.groupName })),
    });
  } catch (error) {
    return apiError(error);
  }
}

async function validateScope(workspaceId: string, monitorId: string | null | undefined, groupId: string | null | undefined) {
  const db = getDb();
  if (monitorId) {
    const [monitor] = await db
      .select({ id: monitors.id })
      .from(monitors)
      .where(and(eq(monitors.id, monitorId), eq(monitors.workspaceId, workspaceId)))
      .limit(1);
    if (!monitor) throw new ApiError(400, "Monitor not found in this workspace", "invalid_monitor");
  }
  if (groupId) {
    const [group] = await db
      .select({ id: monitorGroups.id })
      .from(monitorGroups)
      .where(and(eq(monitorGroups.id, groupId), eq(monitorGroups.workspaceId, workspaceId)))
      .limit(1);
    if (!group) throw new ApiError(400, "Monitor group not found in this workspace", "invalid_group");
  }
}

export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const ctx = await requireApiContext(req, "sla:manage");
    const input = await parseJson(req, slaPolicyInputSchema);
    await validateScope(ctx.workspace.id, input.monitorId, input.monitorGroupId);
    const [policy] = await getDb()
      .insert(slaPolicies)
      .values({
        workspaceId: ctx.workspace.id,
        name: input.name,
        monitorId: input.monitorId ?? null,
        monitorGroupId: input.monitorGroupId ?? null,
        targetPercent: input.targetPercent.toFixed(3),
        period: input.period,
        excludedClassifications: input.excludedClassifications,
        isActive: input.isActive,
      })
      .returning();
    await auditFromApi(ctx, req, {
      action: "sla_policy.created",
      entityType: "sla_policy",
      entityId: policy.id,
      after: { name: policy.name, targetPercent: policy.targetPercent, period: policy.period },
    });
    return apiOk({ policy }, { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}
