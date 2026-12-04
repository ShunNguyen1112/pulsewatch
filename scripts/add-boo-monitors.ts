import "../src/lib/load-env";
import { and, eq } from "drizzle-orm";
import { closeDb, getDb } from "@/db";
import {
  alertChannels,
  alertRuleChannels,
  alertRules,
  auditLogs,
  monitorGroups,
  monitorTags,
  monitors,
  users,
  workspaces,
} from "@/db/schema";
import { encryptJson } from "@/lib/crypto";
import { getWorkspaceEmailConfig } from "@/lib/workspace-email";

const SERVICES: Array<{ name: string; target: string; verifyTls?: boolean }> = [
  { name: "aihub.boo.vn", target: "https://aihub.boo.vn" },
  { name: "boo.vn", target: "https://boo.vn" },
  { name: "booshirt.vn", target: "https://booshirt.vn" },
  { name: "cdp.boo.vn", target: "https://cdp.boo.vn" },
  // The public site serves valid HTTP content with an expired certificate.
  // UptimeRobot-style HTTP checks ignore cert validity; the SSL monitor type
  // is the right place to track expiry.
  { name: "glados.boo.vn", target: "https://glados.boo.vn", verifyTls: false },
  { name: "n8n.boo.vn", target: "https://n8n.boo.vn" },
  { name: "noibo.boo.vn", target: "https://noibo.boo.vn" },
  { name: "pos.boo.vn", target: "https://pos.boo.vn" },
];

const INTERVAL_SECONDS = 300;

async function main() {
  const recipient = process.env.ALERT_EMAIL_TO?.trim();

  const db = getDb();
  let [workspace] = await db
    .select()
    .from(workspaces)
    .where(eq(workspaces.slug, "pulsewatch-operations"))
    .limit(1);
  if (!workspace) {
    [workspace] = await db.select().from(workspaces).limit(1);
  }
  if (!workspace) throw new Error("No workspace exists; run npm run db:seed first");
  const workspaceEmail = await getWorkspaceEmailConfig(workspace.id);

  const [owner] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, process.env.SEED_ADMIN_EMAIL ?? "admin@pulsewatch.local"))
    .limit(1);

  let [group] = await db
    .select()
    .from(monitorGroups)
    .where(and(eq(monitorGroups.workspaceId, workspace.id), eq(monitorGroups.name, "BOO production")))
    .limit(1);
  if (!group) {
    [group] = await db
      .insert(monitorGroups)
      .values({ workspaceId: workspace.id, name: "BOO production", color: "#16a34a" })
      .returning();
  }

  const created: string[] = [];
  for (const service of SERVICES) {
    const [existing] = await db
      .select()
      .from(monitors)
      .where(and(eq(monitors.workspaceId, workspace.id), eq(monitors.target, service.target)))
      .limit(1);
    if (existing) {
      await db
        .update(monitors)
        .set({
          name: service.name,
          groupId: group.id,
          intervalSeconds: INTERVAL_SECONDS,
          timeoutMs: 15000,
          expectedStatusCodes: [200],
          failureThreshold: 2,
          recoveryThreshold: 2,
          nextCheckAt: new Date(),
          deletedAt: null,
          isPaused: false,
          updatedAt: new Date(),
          ...(service.verifyTls === false ? { config: { verifyTls: false } } : {}),
        })
        .where(eq(monitors.id, existing.id));
      created.push(service.name);
    } else {
      const [monitor] = await db
        .insert(monitors)
        .values({
          workspaceId: workspace.id,
          groupId: group.id,
          name: service.name,
          type: "http",
          target: service.target,
          method: "GET",
          intervalSeconds: INTERVAL_SECONDS,
          timeoutMs: 15000,
          expectedStatusCodes: [200],
          failureThreshold: 2,
          recoveryThreshold: 2,
          config: service.verifyTls === false ? { verifyTls: false } : {},
          nextCheckAt: new Date(),
          createdBy: owner?.id ?? null,
          description: "BOO production website uptime check (every 5 minutes).",
        })
        .returning();
      created.push(service.name);
      await db
        .insert(monitorTags)
        .values([
          { monitorId: monitor.id, tag: "boo" },
          { monitorId: monitor.id, tag: "production" },
        ])
        .onConflictDoNothing();
    }
  }

  const [inapp] = await db
    .select()
    .from(alertChannels)
    .where(and(eq(alertChannels.workspaceId, workspace.id), eq(alertChannels.type, "inapp")))
    .limit(1);

  let emailChannel: typeof alertChannels.$inferSelect | undefined;
  [emailChannel] = await db
    .select()
    .from(alertChannels)
    .where(and(eq(alertChannels.workspaceId, workspace.id), eq(alertChannels.name, "Resend - BOO alerts")))
    .limit(1);
  if (recipient && workspaceEmail.resendApiKey) {
    const emailConfig = {
      provider: "resend",
      recipients: [recipient],
      subjectPrefix: "[PulseWatch]",
    };
    if (!emailChannel) {
      [emailChannel] = await db
        .insert(alertChannels)
        .values({
          workspaceId: workspace.id,
          name: "Resend - BOO alerts",
          type: "email",
          config: encryptJson(emailConfig),
          isActive: true,
          createdBy: owner?.id ?? null,
        })
        .returning();
    } else {
      await db
        .update(alertChannels)
        .set({ config: encryptJson(emailConfig), isActive: true, updatedAt: new Date() })
        .where(eq(alertChannels.id, emailChannel.id));
    }
  } else {
    emailChannel = undefined;
    console.log("• Resend channel skipped: configure the workspace key in Settings → Email delivery and set ALERT_EMAIL_TO to bootstrap it.");
  }

  const channelIds = [emailChannel?.id, inapp?.id].filter(Boolean) as string[];
  let [rule] = await db
    .select()
    .from(alertRules)
    .where(and(eq(alertRules.workspaceId, workspace.id), eq(alertRules.name, "BOO production alerts")))
    .limit(1);
  if (!rule) {
    [rule] = await db
      .insert(alertRules)
      .values({
        workspaceId: workspace.id,
        name: "BOO production alerts",
        monitorGroupId: group.id,
        events: [
          "monitor_down",
          "monitor_recovered",
          "high_response_time",
          "ssl_expiring",
          "domain_expiring",
          "heartbeat_missing",
          "incident_unresolved",
          "sla_breached",
        ],
        delaySeconds: 0,
        repeatIntervalSeconds: 0,
        escalationRules: [],
        schedule: { enabled: false, timezone: "Asia/Ho_Chi_Minh", days: [0, 1, 2, 3, 4, 5, 6], start: "00:00", end: "23:59" },
        isActive: true,
      })
      .returning();
  } else {
    await db
      .update(alertRules)
      .set({ monitorGroupId: group.id, repeatIntervalSeconds: 0, isActive: true, updatedAt: new Date() })
      .where(eq(alertRules.id, rule.id));
  }
  await db.delete(alertRuleChannels).where(eq(alertRuleChannels.ruleId, rule.id));
  await db
    .insert(alertRuleChannels)
    .values(channelIds.map((channelId) => ({ ruleId: rule.id, channelId })))
    .onConflictDoNothing();

  await db.insert(auditLogs).values({
    workspaceId: workspace.id,
    actorId: owner?.id ?? null,
    actorType: "system",
    actorLabel: "bootstrap",
    action: "workspace.boo_services_configured",
    entityType: "workspace",
    entityId: workspace.id,
    metadata: {
      services: created,
      intervalSeconds: INTERVAL_SECONDS,
      emailRecipient: recipient,
      emailProvider: "resend",
    },
  });

  console.log(`✓ ${created.length} BOO services configured at ${INTERVAL_SECONDS}s interval:`);
  for (const name of created) console.log(`  - ${name}`);
  if (emailChannel && recipient) console.log(`✓ Email channel: ${emailChannel.name} → ${recipient} via workspace Resend key`);
  console.log(`✓ Alert rule: ${rule.name} (24/7, one notification per incident; repeats disabled)`);
  await closeDb();
}

main().catch(async (error) => {
  console.error("Bootstrap failed:", error);
  await closeDb().catch(() => undefined);
  process.exit(1);
});
