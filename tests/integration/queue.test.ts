import { afterAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { closeDb, getPool } from "@/db";
import { claimJob, completeJob, enqueueJob, reapStaleJobs } from "@/lib/queue";

const suffix = Date.now().toString(36);

afterAll(async () => {
  await getPool().query("DELETE FROM jobs WHERE type = 'retention.cleanup' AND payload->>'test' = 'queue'");
  await closeDb();
});

describe("durable queue", () => {
  it("does not create duplicate jobs for the same dedupe key", async () => {
    const key = `test:dedupe:${suffix}`;
    const first = await enqueueJob({
      type: "retention.cleanup",
      payload: { test: "queue", suffix },
      dedupeKey: key,
    });
    const second = await enqueueJob({
      type: "retention.cleanup",
      payload: { test: "queue", suffix },
      dedupeKey: key,
    });
    expect(first).toBeTruthy();
    expect(second).toBeNull();
    await getPool().query("DELETE FROM jobs WHERE dedupe_key = $1", [key]);
  });

  it("claims a job exactly once", async () => {
    // Vitest only. Other tests may leave queued notification jobs; isolate the
    // queue so the claim assertion is deterministic (never run in production).
    if (process.env.NODE_ENV === "test") {
      await getPool().query("DELETE FROM jobs WHERE status = 'queued'");
    }
    const key = `test:claim:${suffix}`;
    const id = await enqueueJob({
      type: "retention.cleanup",
      payload: { test: "queue", suffix },
      dedupeKey: key,
      priority: 50,
    });
    expect(id).toBeTruthy();
    // PGlite's socket multiplexer can briefly lag across connections; real
    // PostgreSQL is immediately consistent. Poll for the committed row.
    let first = null;
    for (let attempt = 0; attempt < 10 && !first; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      first = await claimJob(`test-worker-${suffix}`);
    }
    const second = await claimJob(`test-worker-${suffix}`);
    expect(first?.id).toBe(id);
    expect(second).toBeNull();
    if (first) await completeJob(first.id);
    await getPool().query("DELETE FROM jobs WHERE dedupe_key = $1", [key]);
  });

  it("reclaims a job whose worker lease expired", async () => {
    if (process.env.NODE_ENV === "test") {
      await getPool().query("DELETE FROM jobs WHERE status = 'queued'");
    }
    const key = `test:lease:${suffix}`;
    const id = await enqueueJob({
      type: "retention.cleanup",
      payload: { test: "queue", suffix },
      dedupeKey: key,
    });
    let claimed = null;
    for (let attempt = 0; attempt < 10 && !claimed; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      claimed = await claimJob(`test-lease-worker-${suffix}`, 1);
    }
    expect(claimed?.id).toBe(id);
    await new Promise((resolve) => setTimeout(resolve, 50));
    const reaped = await reapStaleJobs();
    expect(reaped).toBeGreaterThanOrEqual(1);
    await getPool().query("DELETE FROM jobs WHERE dedupe_key = $1", [key]);
  });
});
