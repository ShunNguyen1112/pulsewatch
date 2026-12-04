import { afterAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { closeDb, getDb } from "@/db";
import { incidents, monitors, users, workspaceMembers, workspaces } from "@/db/schema";
import { applyCheckOutcome } from "@/lib/monitor/state";
import type { CheckOutcome } from "@/lib/monitor/checker";

const suffix = Date.now().toString(36);

function outcome(status: "up" | "down"): CheckOutcome {
  return {
    status,
    responseTimeMs: 100,
    httpStatusCode: status === "up" ? 200 : 500,
    errorType: status === "up" ? null : "http_status",
    errorMessage: status === "up" ? null : "Simulated 500",
    isEngineError: false,
    metadata: { test: true },
  };
}

let workspaceId: string;
let monitorId: string;

afterAll(async () => {
  if (workspaceId) {
    await getDb().delete(workspaces).where(eq(workspaces.id, workspaceId));
  }
  await closeDb();
});

describe("incident state machine", () => {
  it("opens after the failure threshold and resolves after the recovery threshold", async () => {
    const db = getDb();
    const [user] = await db
      .insert(users)
      .values({
        name: "Test User",
        email: `state-${suffix}@test.local`,
        passwordHash: "not-used",
        timezone: "UTC",
      })
      .returning();
    const [workspace] = await db
      .insert(workspaces)
      .values({ name: `State Test ${suffix}`, slug: `state-test-${suffix}`, createdBy: user.id })
      .returning();
    workspaceId = workspace.id;
    await db.insert(workspaceMembers).values({ workspaceId: workspace.id, userId: user.id, role: "owner" });
    const [monitor] = await db
      .insert(monitors)
      .values({
        workspaceId: workspace.id,
        name: `State monitor ${suffix}`,
        type: "http",
        target: "https://example.com",
        intervalSeconds: 60,
        failureThreshold: 2,
        recoveryThreshold: 2,
        nextCheckAt: new Date(Date.now() + 86_400_000),
        createdBy: user.id,
      })
      .returning();
    monitorId = monitor.id;

    const t0 = Date.now();
    const first = await applyCheckOutcome({
      monitorId,
      workspaceId,
      checkedAt: new Date(t0),
      kind: "manual",
      outcome: outcome("down"),
      maintenance: null,
    });
    expect(first.status).toBe("degraded");
    expect(first.incidentCreated).toBeNull();

    const second = await applyCheckOutcome({
      monitorId,
      workspaceId,
      checkedAt: new Date(t0 + 60_000),
      kind: "confirmation",
      outcome: outcome("down"),
      maintenance: null,
    });
    expect(second.status).toBe("down");
    expect(second.incidentCreated).not.toBeNull();
    const incidentId = second.incidentCreated!.id;

    const third = await applyCheckOutcome({
      monitorId,
      workspaceId,
      checkedAt: new Date(t0 + 120_000),
      kind: "scheduled",
      outcome: outcome("up"),
      maintenance: null,
    });
    expect(third.status).toBe("down");
    expect(third.incidentResolved).toBeNull();

    const fourth = await applyCheckOutcome({
      monitorId,
      workspaceId,
      checkedAt: new Date(t0 + 180_000),
      kind: "scheduled",
      outcome: outcome("up"),
      maintenance: null,
    });
    expect(fourth.status).toBe("up");
    expect(fourth.incidentResolved?.id).toBe(incidentId);
    expect(fourth.incidentResolved?.durationSeconds).toBe(180);

    const [incident] = await db.select().from(incidents).where(eq(incidents.id, incidentId));
    expect(incident?.status).toBe("resolved");
    expect(incident?.resolvedAt).not.toBeNull();

    const [stored] = await db.select().from(monitors).where(eq(monitors.id, monitorId));
    expect(stored?.currentStatus).toBe("up");
    expect(stored?.consecutiveFailures).toBe(0);
    expect(stored?.consecutiveSuccesses).toBe(2);
  });

  it("never marks a monitor down when the monitoring engine fails", async () => {
    const result = await applyCheckOutcome({
      monitorId,
      workspaceId,
      checkedAt: new Date(),
      kind: "scheduled",
      outcome: {
        status: "unknown",
        responseTimeMs: null,
        httpStatusCode: null,
        errorType: "engine_error",
        errorMessage: "Internal dispatcher failure",
        isEngineError: true,
        metadata: {},
      },
      maintenance: null,
    });
    expect(result.status).toBe("up");
    const [stored] = await getDb().select().from(monitors).where(eq(monitors.id, monitorId));
    expect(stored?.currentStatus).toBe("up");
    expect(stored?.consecutiveFailures).toBe(0);
  });
});
