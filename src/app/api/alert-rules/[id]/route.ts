import { and, eq, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import { alertChannels, alertRuleChannels, alertRules, monitorGroups, monitors } from "@/db/schema";
import { ApiError, apiError, apiOk, assertSameOrigin, parseJson, requireApiContext } from "@/lib/api";
import { auditFromApi } from "@/lib/audit";
import { alertRuleInputSchema } from "@/lib/validation";

export const runtime = "nodejs";
type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, { params }: Params) {
  try {
    assertSameOrigin(req);
    const ctx = await requireApiContext(req, "channels:manage");
    const { id } = await params;
    const db = getDb();
    const [existing] = await db
      .select()
      .from(alertRules)
      .where(and(eq(alertRules.id, id), eq(alertRules.workspaceId, ctx.workspace.id)))
      .limit(1);
    if (!existing) throw new ApiError(404, "Alert rule not found", "rule_not_found");
    const input = await parseJson(req, alertRuleInputSchema);
    const channels = await db
      .select({ id: alertChannels.id })
      .from(alertChannels)
      .where(and(eq(alertChannels.workspaceId, ctx.workspace.id), inArray(alertChannels.id, input.channelIds)));
    if (channels.length !== new Set(input.channelIds).size) {
      throw new ApiError(400, "One or more alert channels do not belong to this workspace", "invalid_channels");
    }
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
    const updated = await db.transaction(async (tx) => {
      const [rule] = await tx
        .update(alertRules)
        .set({
          name: input.name,
          monitorId: input.monitorId ?? null,
          monitorGroupId: input.monitorGroupId ?? null,
          events: input.events,
          delaySeconds: input.delaySeconds,
          repeatIntervalSeconds: input.repeatIntervalSeconds,
          escalationRules: input.escalationRules,
          schedule: input.schedule,
          isActive: input.isActive,
          updatedAt: new Date(),
        })
        .where(eq(alertRules.id, id))
        .returning();
      await tx.delete(alertRuleChannels).where(eq(alertRuleChannels.ruleId, id));
      await tx.insert(alertRuleChannels).values(
        input.channelIds.map((channelId) => ({ ruleId: id, channelId })),
      );
      return rule;
    });
    await auditFromApi(ctx, req, {
      action: "alert_rule.updated",
      entityType: "alert_rule",
      entityId: id,
      before: { name: existing.name, events: existing.events, isActive: existing.isActive },
      after: { name: updated.name, events: updated.events, isActive: updated.isActive },
    });
    return apiOk({ rule: { ...updated, channelIds: input.channelIds } });
  } catch (error) {
    return apiError(error);
  }
}

export async function DELETE(req: Request, { params }: Params) {
  try {
    assertSameOrigin(req);
    const ctx = await requireApiContext(req, "channels:manage");
    const { id } = await params;
    const db = getDb();
    const [existing] = await db
      .select()
      .from(alertRules)
      .where(and(eq(alertRules.id, id), eq(alertRules.workspaceId, ctx.workspace.id)))
      .limit(1);
    if (!existing) throw new ApiError(404, "Alert rule not found", "rule_not_found");
    await db.delete(alertRules).where(eq(alertRules.id, id));
    await auditFromApi(ctx, req, {
      action: "alert_rule.deleted",
      entityType: "alert_rule",
      entityId: id,
      before: { name: existing.name },
    });
    return apiOk({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
