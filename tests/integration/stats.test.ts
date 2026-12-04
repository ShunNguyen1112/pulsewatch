import { afterAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { closeDb, getDb } from "@/db";
import { monitorChecks, monitorStatusHistory, monitors, users, workspaceMembers, workspaces } from "@/db/schema";
import { calculateMonitorStats } from "@/lib/stats";

const suffix = Date.now().toString(36);
const createdWorkspaceIds: string[] = [];
let fixtureCounter = 0;

afterAll(async () => {
  for (const id of createdWorkspaceIds) {
    await getDb().delete(workspaces).where(eq(workspaces.id, id));
  }
  await closeDb();
});

async function buildFixture(options: { gap?: boolean }) {
  const db = getDb();
  const local = `${suffix}-${fixtureCounter++}`;
  const [user] = await db
    .insert(users)
    .values({ name: "Stats User", email: `stats-${local}@test.local`, passwordHash: "unused", timezone: "UTC" })
    .returning();
  const [workspace] = await db
    .insert(workspaces)
    .values({ name: `Stats ${local}`, slug: `stats-${local}`, createdBy: user.id })
    .returning();
  const workspaceId = workspace.id;
  createdWorkspaceIds.push(workspaceId);
  await db.insert(workspaceMembers).values({ workspaceId, userId: user.id, role: "owner" });
  const to = new Date();
  const from = new Date(to.getTime() - 3 * 3600_000);
  const [monitor] = await db
    .insert(monitors)
    .values({
      workspaceId,
      name: `Stats monitor ${suffix}`,
      type: "http",
      target: "https://example.com",
      intervalSeconds: 60,
      createdAt: from,
      nextCheckAt: new Date(to.getTime() + 86_400_000),
      createdBy: user.id,
      currentStatus: "up",
      statusChangedAt: to,
    })
    .returning();
  const downStart = new Date(from.getTime() + 3600_000);
  const downEnd = new Date(from.getTime() + 5400_000);
  await db.insert(monitorStatusHistory).values([
    { monitorId: monitor.id, status: "up", startedAt: from, endedAt: downStart },
    { monitorId: monitor.id, status: "down", startedAt: downStart, endedAt: downEnd },
    { monitorId: monitor.id, status: "up", startedAt: downEnd, endedAt: null },
  ]);

  const checks: Array<typeof monitorChecks.$inferInsert> = [];
  if (options.gap) {
    for (const at of [from, new Date(from.getTime() + 3600_000)]) {
      checks.push({
        monitorId: monitor.id,
        workspaceId,
        status: "up",
        checkedAt: at,
        responseTimeMs: 50,
        location: "test",
      });
    }
  } else {
    for (let at = from.getTime(); at <= to.getTime(); at += 60_000) {
      const status = at >= downStart.getTime() && at < downEnd.getTime() ? "down" : "up";
      checks.push({
        monitorId: monitor.id,
        workspaceId,
        status,
        checkedAt: new Date(at),
        responseTimeMs: status === "down" ? 500 : 50,
        location: "test",
      });
    }
  }
  await db.insert(monitorChecks).values(checks);
  return { monitor, from, to };
}

describe("time-weighted uptime", () => {
  it("computes downtime and uptime from status intervals without counting gaps as uptime", async () => {
    const { monitor, from, to } = await buildFixture({});
    const stats = await calculateMonitorStats(monitor.id, from, to);
    expect(stats).not.toBeNull();
    expect(stats!.monitoredSeconds).toBeGreaterThan(10_700);
    expect(stats!.actualDowntimeSeconds).toBeGreaterThanOrEqual(1795);
    expect(stats!.actualDowntimeSeconds).toBeLessThanOrEqual(1805);
    expect(stats!.uptimePercent).toBeCloseTo(83.33, 1);
    expect(stats!.noDataSeconds).toBeLessThan(10);
  });

  it("reports no-data time instead of inflating uptime coverage", async () => {
    const { monitor, from, to } = await buildFixture({ gap: true });
    const stats = await calculateMonitorStats(monitor.id, from, to);
    expect(stats).not.toBeNull();
    expect(stats!.noDataSeconds).toBeGreaterThan(3000);
    expect(stats!.monitoredSeconds).toBeLessThan(1000);
  });
});
