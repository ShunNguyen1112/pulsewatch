import "../src/lib/load-env";
import bcrypt from "bcryptjs";
import { and, eq, sql } from "drizzle-orm";
import { closeDb, getDb } from "@/db";
import { alertChannels, alertRuleChannels, alertRules, users, workspaceMembers, workspaces } from "@/db/schema";
import { encryptJson } from "@/lib/crypto";
import { uniqueWorkspaceSlug } from "@/lib/workspaces";

async function main() {
  if (process.env.NODE_ENV === "production" && process.env.ALLOW_SEED !== "true") {
    throw new Error("Refusing to seed a production database. Set ALLOW_SEED=true to override.");
  }
  const email = (process.env.SEED_ADMIN_EMAIL ?? "").trim().toLowerCase();
  const password = process.env.SEED_ADMIN_PASSWORD ?? "";
  const name = process.env.SEED_ADMIN_NAME ?? "Administrator";
  const workspaceName = process.env.SEED_WORKSPACE_NAME ?? "Operations";
  if (!email || !password) throw new Error("SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD are required");
  if (password.length < 10) throw new Error("SEED_ADMIN_PASSWORD must be at least 10 characters");

  const db = getDb();
  let [user] = await db
    .select()
    .from(users)
    .where(sql`lower(${users.email}) = ${email}`)
    .limit(1);
  if (!user) {
    [user] = await db
      .insert(users)
      .values({
        name,
        email,
        passwordHash: await bcrypt.hash(password, 12),
        timezone: "Asia/Ho_Chi_Minh",
        lastLoginAt: new Date(),
      })
      .returning();
    console.log(`✓ Created user ${email}`);
  } else {
    console.log(`• User ${email} already exists (password unchanged)`);
  }

  let [workspace] = await db.select().from(workspaces).where(eq(workspaces.slug, "pulsewatch-operations")).limit(1);
  if (!workspace) {
    [workspace] = await db
      .insert(workspaces)
      .values({
        name: workspaceName,
        slug: await uniqueWorkspaceSlug("pulsewatch-operations"),
        timezone: "Asia/Ho_Chi_Minh",
        createdBy: user.id,
        brandColor: "#16a34a",
      })
      .returning();
    console.log(`✓ Created workspace ${workspace.name}`);
  }

  const [membership] = await db
    .select()
    .from(workspaceMembers)
    .where(and(eq(workspaceMembers.workspaceId, workspace.id), eq(workspaceMembers.userId, user.id)))
    .limit(1);
  if (!membership) {
    await db.insert(workspaceMembers).values({ workspaceId: workspace.id, userId: user.id, role: "owner" });
  }

  let [channel] = await db
    .select()
    .from(alertChannels)
    .where(and(eq(alertChannels.workspaceId, workspace.id), eq(alertChannels.type, "inapp")))
    .limit(1);
  if (!channel) {
    [channel] = await db
      .insert(alertChannels)
      .values({
        workspaceId: workspace.id,
        name: "In-app notifications",
        type: "inapp",
        config: encryptJson({}),
        isActive: true,
        createdBy: user.id,
      })
      .returning();
  }
  let [rule] = await db
    .select()
    .from(alertRules)
    .where(and(eq(alertRules.workspaceId, workspace.id), eq(alertRules.name, "All monitor incidents")))
    .limit(1);
  if (!rule) {
    [rule] = await db
      .insert(alertRules)
      .values({
        workspaceId: workspace.id,
        name: "All monitor incidents",
        events: ["monitor_down", "monitor_recovered", "high_response_time", "ssl_expiring", "domain_expiring", "heartbeat_missing", "sla_breached"],
        isActive: true,
      })
      .returning();
  }
  await db
    .insert(alertRuleChannels)
    .values({ ruleId: rule.id, channelId: channel.id })
    .onConflictDoNothing();

  console.log("");
  console.log("Seed complete. Sign in with:");
  console.log(`  Email:    ${email}`);
  console.log("  Password: (value of SEED_ADMIN_PASSWORD)");
  console.log("No demo monitors were created. Run `npm run db:add-boo` to add BOO production URLs.");
  await closeDb();
}

main().catch(async (error) => {
  console.error("Seed failed:", error);
  await closeDb().catch(() => undefined);
  process.exit(1);
});
