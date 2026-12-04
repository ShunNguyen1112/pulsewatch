import { afterAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { closeDb, getDb } from "@/db";
import {
  incidents,
  monitorChecks,
  monitorStatusHistory,
  monitors,
  slaPolicies,
  users,
  workspaceMembers,
  workspaces,
} from "@/db/schema";
import { calculateMonitorStats, evaluateSla } from "@/lib/stats";

const suffix = Date.now().toString(36);
let workspaceId: string;

afterAll(async () => {
  if (workspaceId) await getDb().delete(workspaces).where(eq(workspaces.id, workspaceId));
  await closeDb();
});

describe("SLA evaluation", () => {
  it("reports actual and adjusted uptime separately using approved exclusions", async () => {
    const db = getDb();
    const [user] = await db
      .insert(users)
      .values({ name: "SLA User", email: `sla-${suffix}@test.local`, passwordHash: "unused", timezone: "UTC" })
      .returning();
    const [workspace] = await db
      .insert(workspaces)
      .values({ name: `SLA ${suffix}`, slug: `sla-${suffix}`, createdBy: user.id })
      .returning();
    workspaceId = workspace.id;
    await db.insert(workspaceMembers).values({ workspaceId, userId: user.id, role: "owner" });
    const to = new Date();
    const from = new Date(to.getTime() - 3 * 3600_000);
    const [monitor] = await db
      .insert(monitors)
      .values({
        workspaceId,
        name: `SLA monitor ${suffix}`,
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
    for (let at = from.getTime(); at <= to.getTime(); at += 60_000) {
      checks.push({
        monitorId: monitor.id,
        workspaceId,
        status: at >= downStart.getTime() && at < downEnd.getTime() ? "down" : "up",
        checkedAt: new Date(at),
        responseTimeMs: 100,
        location: "test",
      });
    }
    await db.insert(monitorChecks).values(checks);
    await db.insert(incidents).values({
      workspaceId,
      monitorId: monitor.id,
      status: "resolved",
      severity: "p3",
      title: "Planned work",
      startedAt: downStart,
      detectedAt: downStart,
      resolvedAt: downEnd,
      durationSeconds: 1800,
      rootCause: "planned_maintenance",
      downtimeClassification: "planned_maintenance",
    });
    const [policy] = await db
      .insert(slaPolicies)
      .values({
        workspaceId,
        name: "SLA test",
        monitorId: monitor.id,
        targetPercent: "99.900",
        period: "monthly",
        excludedClassifications: ["planned_maintenance"],
      })
      .returning();

    const stats = await calculateMonitorStats(monitor.id, from, to);
    expect(stats!.actualDowntimeSeconds).toBeGreaterThanOrEqual(1795);
    expect(stats!.uptimePercent).toBeCloseTo(83.33, 1);

    const evaluation = await evaluateSla(policy, from, to);
    expect(evaluation).not.toBeNull();
    expect(evaluation!.actualUptime).toBeCloseTo(83.33, 1);
    expect(evaluation!.adjustedUptime).toBeGreaterThan(99.9);
    expect(evaluation!.excludedDowntimeSeconds).toBeGreaterThanOrEqual(1795);
    expect(evaluation!.adjustedDowntimeSeconds).toBeLessThanOrEqual(10);
    expect(evaluation!.status).toBe("passed");
    expect(evaluation!.actualStatus).toBe("failed");
  });
});
