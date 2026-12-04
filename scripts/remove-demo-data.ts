import "../src/lib/load-env";
import { and, eq, inArray, like, or, sql } from "drizzle-orm";
import { closeDb, getDb, getPool } from "@/db";
import { auditLogs, monitorGroups, monitors, workspaces } from "@/db/schema";

/**
 * One-off cleanup for the original demo seed (example.com, httpbin, public demos,
 * heartbeat demo). Keeps the BOO production monitors and their alert routing.
 */
async function main() {
  const db = getDb();
  const pool = getPool();
  const [workspace] = await db
    .select()
    .from(workspaces)
    .where(eq(workspaces.slug, "pulsewatch-operations"))
    .limit(1);
  if (!workspace) throw new Error("Workspace not found");

  const [demoGroup] = await db
    .select()
    .from(monitorGroups)
    .where(and(eq(monitorGroups.workspaceId, workspace.id), eq(monitorGroups.name, "Public demos")))
    .limit(1);

  const demoMonitors = await db
    .select({ id: monitors.id, name: monitors.name })
    .from(monitors)
    .where(
      and(
        eq(monitors.workspaceId, workspace.id),
        or(
          demoGroup ? eq(monitors.groupId, demoGroup.id) : sql`false`,
          like(monitors.target, "%example.com%"),
          like(monitors.target, "%httpbin.org%"),
          like(monitors.name, "Example%"),
        ),
      ),
    );
  const ids = demoMonitors.map((monitor) => monitor.id);
  if (ids.length === 0) {
    console.log("No demo monitors remain.");
    await closeDb();
    return;
  }

  const idText = ids;
  await pool.query(
    `DELETE FROM notification_logs
     WHERE monitor_id = ANY($1::uuid[])
        OR incident_id IN (SELECT id FROM incidents WHERE monitor_id = ANY($1::uuid[]))`,
    [ids],
  );
  await pool.query(`DELETE FROM in_app_notifications WHERE monitor_id = ANY($1::uuid[])`, [ids]);
  await pool.query(`DELETE FROM jobs WHERE payload->>'monitorId' = ANY($1::text[])`, [idText]);
  await pool.query(`DELETE FROM incidents WHERE monitor_id = ANY($1::uuid[])`, [ids]);
  await pool.query(`DELETE FROM monitor_checks WHERE monitor_id = ANY($1::uuid[])`, [ids]);
  await pool.query(`DELETE FROM monitor_status_history WHERE monitor_id = ANY($1::uuid[])`, [ids]);
  await pool.query(`DELETE FROM monitor_tags WHERE monitor_id = ANY($1::uuid[])`, [ids]);
  await pool.query(`DELETE FROM sla_policies WHERE monitor_id = ANY($1::uuid[])`, [ids]);
  await pool.query(`DELETE FROM audit_logs WHERE entity_type = 'monitor' AND entity_id = ANY($1::text[])`, [idText]);
  await pool.query(`DELETE FROM monitors WHERE id = ANY($1::uuid[])`, [ids]);
  await pool.query(`DELETE FROM status_pages WHERE workspace_id = $1 AND slug = 'pulsewatch-demo'`, [workspace.id]);
  if (demoGroup) await pool.query(`DELETE FROM monitor_groups WHERE id = $1`, [demoGroup.id]);

  await db.insert(auditLogs).values({
    workspaceId: workspace.id,
    actorType: "system",
    actorLabel: "cleanup",
    action: "demo_data.removed",
    entityType: "workspace",
    entityId: workspace.id,
    metadata: { removed: demoMonitors.map((monitor) => monitor.name) },
  });

  console.log(`✓ Removed ${ids.length} demo monitors:`);
  for (const monitor of demoMonitors) console.log(`  - ${monitor.name}`);
  console.log("✓ Removed demo group, status page and SLA policies");
  await closeDb();
}

main().catch(async (error) => {
  console.error("Cleanup failed:", error);
  await closeDb().catch(() => undefined);
  process.exit(1);
});
