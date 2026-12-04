import { and, eq, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import { alertChannels, alertRuleChannels, alertRules, monitorGroups, monitors } from "@/db/schema";
import { ApiError, apiError, apiOk, assertSameOrigin, parseJson, requireApiContext } from "@/lib/api";
import { auditFromApi } from "@/lib/audit";
import { alertRuleInputSchema } from "@/lib/validation";

export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    const ctx = await requireApiContext(req, "channels:read");
    const db = getDb();
    const rules = await db
      .select()
      .from(alertRules)
      .where(eq(alertRules.workspaceId, ctx.workspace.id))
      .orderBy(alertRules.createdAt);
    const links = rules.length
      ? await db
          .select({ ruleId: alertRuleChannels.ruleId, channelId: alertRuleChannels.channelId })
          .from(alertRuleChannels)
          .where(inArray(alertRuleChannels.ruleId, rules.map((r) => r.id)))
      : [];
    const byRule = new Map<string, string[]>();
    for (const link of links) {
      const list = byRule.get(link.ruleId) ?? [];
      list.push(link.channelId);
      byRule.set(link.ruleId, list);
    }
    return apiOk({ rules: rules.map((rule) => ({ ...rule, channelIds: byRule.get(rule.id) ?? [] })) });
  } catch (error) {
    return apiError(error);
  }
}

async function validateScope(
  workspaceId: string,
  channelIds: string[],
  monitorId: string | null,
  groupId: string | null,
) {
  const db = getDb();
  const channels = await db
    .select({ id: alertChannels.id })
    .from(alertChannels)
    .where(and(eq(alertChannels.workspaceId, workspaceId), inArray(alertChannels.id, channelIds)));
  if (channels.length !== new Set(channelIds).size) {
    throw new ApiError(400, "One or more alert channels do not belong to this workspace", "invalid_channels");
  }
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
    const ctx = await requireApiContext(req, "channels:manage");
    const input = await parseJson(req, alertRuleInputSchema);
    await validateScope(ctx.workspace.id, input.channelIds, input.monitorId ?? null, input.monitorGroupId ?? null);
    const db = getDb();
    const rule = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(alertRules)
        .values({
          workspaceId: ctx.workspace.id,
          name: input.name,
          monitorId: input.monitorId ?? null,
          monitorGroupId: input.monitorGroupId ?? null,
          events: input.events,
          delaySeconds: input.delaySeconds,
          repeatIntervalSeconds: input.repeatIntervalSeconds,
          escalationRules: input.escalationRules,
          schedule: input.schedule,
          isActive: input.isActive,
        })
        .returning();
      await tx.insert(alertRuleChannels).values(
        input.channelIds.map((channelId) => ({ ruleId: created.id, channelId })),
      );
      return created;
    });
    await auditFromApi(ctx, req, {
      action: "alert_rule.created",
      entityType: "alert_rule",
      entityId: rule.id,
      after: { name: rule.name, events: rule.events, channelIds: input.channelIds },
    });
    return apiOk({ rule: { ...rule, channelIds: input.channelIds } }, { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}
