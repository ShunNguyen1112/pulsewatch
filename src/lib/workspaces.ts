import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { alertChannels, alertRuleChannels, alertRules, workspaceMembers, workspaces } from "@/db/schema";
import { encryptJson } from "@/lib/crypto";
import { slugify } from "@/lib/utils";

export async function uniqueWorkspaceSlug(base: string): Promise<string> {
  const db = getDb();
  const root = slugify(base) || "workspace";
  for (let i = 0; i < 20; i++) {
    const candidate = i === 0 ? root : `${root}-${i + 1}`;
    const [existing] = await db.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.slug, candidate)).limit(1);
    if (!existing) return candidate;
  }
  return `${root}-${Date.now().toString(36)}`;
}

/** Create a workspace and its default in-app alerting route. */
export async function createWorkspaceForUser(input: {
  userId: string;
  name: string;
  timezone?: string;
}): Promise<{ id: string; name: string; slug: string }> {
  const db = getDb();
  const slug = await uniqueWorkspaceSlug(input.name);
  return db.transaction(async (tx) => {
    const [workspace] = await tx
      .insert(workspaces)
      .values({
        name: input.name.trim(),
        slug,
        timezone: input.timezone ?? "UTC",
        createdBy: input.userId,
      })
      .returning();
    await tx.insert(workspaceMembers).values({
      workspaceId: workspace.id,
      userId: input.userId,
      role: "owner",
    });
    const [channel] = await tx
      .insert(alertChannels)
      .values({
        workspaceId: workspace.id,
        name: "In-app notifications",
        type: "inapp",
        config: encryptJson({}),
        isActive: true,
        createdBy: input.userId,
      })
      .returning();
    const [rule] = await tx
      .insert(alertRules)
      .values({
        workspaceId: workspace.id,
        name: "All monitor incidents",
        events: ["monitor_down", "monitor_recovered", "high_response_time", "ssl_expiring", "domain_expiring", "heartbeat_missing", "sla_breached"],
        isActive: true,
      })
      .returning();
    await tx.insert(alertRuleChannels).values({ ruleId: rule.id, channelId: channel.id });
    return { id: workspace.id, name: workspace.name, slug: workspace.slug };
  });
}
