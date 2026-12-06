import "../src/lib/load-env";
import { eq } from "drizzle-orm";
import { closeDb, getDb, getPool } from "@/db";
import { auditLogs, workspaces } from "@/db/schema";

const CONFIRM = "RESET_HISTORY";

type Counts = Record<string, number>;

async function count(pool: ReturnType<typeof getPool>, sql: string, params: unknown[] = []): Promise<number> {
  const result = await pool.query<{ count: string }>(sql, params);
  return Number(result.rows[0]?.count ?? 0);
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  if (!dryRun && process.env.CONFIRM_RESET !== CONFIRM) {
    throw new Error(
      `Refusing to delete data. Re-run with CONFIRM_RESET=${CONFIRM} (add --dry-run to preview).`,
    );
  }

  const db = getDb();
  const pool = getPool();
  const slug = process.env.RESET_WORKSPACE_SLUG?.trim();
  let workspaceId: string | null = null;
  if (slug) {
    const [workspace] = await db.select().from(workspaces).where(eq(workspaces.slug, slug)).limit(1);
    if (!workspace) throw new Error(`Workspace not found: ${slug}`);
    workspaceId = workspace.id;
  }
  const scope = workspaceId ? "workspace" : "all workspaces";
  const scopeParam = workspaceId ? [workspaceId] : [];
  const workspaceFilter = workspaceId ? "workspace_id = $1" : "TRUE";
  const jobFilter = workspaceId ? "payload->>'workspaceId' = $1" : "TRUE";

  const counts: Counts = {
    monitors: await count(
      pool,
      `SELECT COUNT(*) FROM monitors WHERE deleted_at IS NULL AND ${workspaceFilter}`,
      scopeParam,
    ),
    checks: await count(pool, `SELECT COUNT(*) FROM monitor_checks WHERE ${workspaceFilter}`, scopeParam),
    incidents: await count(pool, `SELECT COUNT(*) FROM incidents WHERE ${workspaceFilter}`, scopeParam),
    status_history: await count(
      pool,
      `SELECT COUNT(*) FROM monitor_status_history WHERE monitor_id IN (SELECT id FROM monitors WHERE ${workspaceFilter})`,
      scopeParam,
    ),
    uptime_hourly: await count(pool, `SELECT COUNT(*) FROM uptime_hourly WHERE ${workspaceFilter}`, scopeParam),
    uptime_daily: await count(pool, `SELECT COUNT(*) FROM uptime_daily WHERE ${workspaceFilter}`, scopeParam),
    notifications: await count(pool, `SELECT COUNT(*) FROM notification_logs WHERE ${workspaceFilter}`, scopeParam),
    jobs: await count(pool, `SELECT COUNT(*) FROM jobs WHERE ${jobFilter}`, scopeParam),
  };

  console.log(`Reset scope: ${scope}${slug ? ` (${slug})` : ""}`);
  console.log(JSON.stringify(counts, null, 2));
  if (dryRun) {
    console.log("\nDry run only. Nothing was deleted.");
    await closeDb();
    return;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`DELETE FROM notification_logs WHERE ${workspaceFilter}`, scopeParam);
    await client.query(`DELETE FROM in_app_notifications WHERE ${workspaceFilter}`, scopeParam);
    await client.query(
      `DELETE FROM status_page_incidents WHERE incident_id IN (SELECT id FROM incidents WHERE ${workspaceFilter})`,
      scopeParam,
    );
    await client.query(
      `DELETE FROM incident_notes WHERE incident_id IN (SELECT id FROM incidents WHERE ${workspaceFilter})`,
      scopeParam,
    );
    await client.query(
      `DELETE FROM incident_events WHERE incident_id IN (SELECT id FROM incidents WHERE ${workspaceFilter})`,
      scopeParam,
    );
    await client.query(`DELETE FROM incidents WHERE ${workspaceFilter}`, scopeParam);
    await client.query(`DELETE FROM monitor_checks WHERE ${workspaceFilter}`, scopeParam);
    await client.query(
      `DELETE FROM monitor_status_history WHERE monitor_id IN (SELECT id FROM monitors WHERE ${workspaceFilter})`,
      scopeParam,
    );
    await client.query(`DELETE FROM uptime_hourly WHERE ${workspaceFilter}`, scopeParam);
    await client.query(`DELETE FROM uptime_daily WHERE ${workspaceFilter}`, scopeParam);
    await client.query(`DELETE FROM jobs WHERE ${jobFilter}`, scopeParam);
    await client.query(
      `UPDATE monitors
       SET current_status = CASE WHEN is_paused THEN 'paused'::monitor_status ELSE 'unknown'::monitor_status END,
           status_changed_at = NOW(),
           last_checked_at = NULL,
           last_response_time_ms = NULL,
           consecutive_failures = 0,
           consecutive_successes = 0,
           first_failure_at = NULL,
           last_failure_at = NULL,
           alert_state = '{}'::jsonb,
           next_check_at = CASE WHEN is_paused THEN NULL ELSE NOW() END,
           updated_at = NOW()
       WHERE deleted_at IS NULL AND ${workspaceFilter}`,
      scopeParam,
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }

  await db.insert(auditLogs).values({
    workspaceId,
    actorType: "system",
    actorLabel: "reset-history",
    action: "history.reset",
    entityType: "workspace",
    entityId: workspaceId,
    metadata: { scope, counts },
  });

  console.log("\nHistory/KPI reset complete. Monitors, users, alert channels and settings were preserved.");
  console.log("Start the worker again; the first check will recreate fresh status history.");
  await closeDb();
}

main().catch(async (error) => {
  console.error("Reset failed:", error);
  await closeDb().catch(() => undefined);
  process.exit(1);
});
