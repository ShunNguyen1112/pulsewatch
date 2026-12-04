import "../lib/load-env";
import os from "node:os";
import crypto from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { getPool } from "@/db";
import { claimJob, completeJob, enqueueJob, failJob, queueStats, reapStaleJobs } from "@/lib/queue";
import { runMonitorCheckJob } from "@/lib/monitor/job";
import { scheduleDueMonitors } from "@/lib/monitor/scheduler";
import { dispatchAlert, runIncidentReminders } from "@/lib/alerts";
import { cleanupOldData, rollupAggregates } from "@/lib/aggregates";
import { runSlaScan } from "@/lib/sla-scan";
import { cleanupRateLimits } from "@/lib/rate-limit";

const CONCURRENCY = Math.max(1, Math.min(50, Number(process.env.WORKER_CONCURRENCY ?? 10)));
const WORKER_ID = `${os.hostname()}-${process.pid}-${crypto.randomBytes(3).toString("hex")}`;
const SCHEDULER_ID = `${WORKER_ID}:scheduler`;
const VERSION = process.env.npm_package_version ?? "1.0.0";
const CHECK_INTERVAL = Math.max(500, Number(process.env.SCHEDULER_INTERVAL_MS ?? 2000));
const LOCATION = process.env.WORKER_LOCATION ?? "public-1";

let stopping = false;
let jobsProcessed = 0;
let activeJobs = 0;
let lastError: string | null = null;
let lastHeartbeatAt = Date.now();

function log(message: string, extra?: Record<string, unknown>) {
  const payload = extra ? ` ${JSON.stringify(extra)}` : "";
  console.log(`[worker ${new Date().toISOString()}] ${message}${payload}`);
}

async function heartbeat(kind: "worker" | "scheduler", status = "healthy") {
  const id = kind === "worker" ? WORKER_ID : SCHEDULER_ID;
  try {
    await getPool().query(
      `INSERT INTO worker_heartbeats
         (worker_id, kind, status, hostname, version, jobs_processed, last_error, metadata, started_at, last_seen_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,NOW(),NOW())
       ON CONFLICT (worker_id) DO UPDATE SET
         status = EXCLUDED.status,
         jobs_processed = EXCLUDED.jobs_processed,
         last_error = EXCLUDED.last_error,
         metadata = EXCLUDED.metadata,
         last_seen_at = NOW()`,
      [
        id,
        kind,
        status,
        os.hostname(),
        VERSION,
        kind === "worker" ? jobsProcessed : 0,
        lastError,
        JSON.stringify({ concurrency: CONCURRENCY, location: LOCATION, platform: process.platform }),
      ],
    );
    lastHeartbeatAt = Date.now();
  } catch (error) {
    lastError = (error as Error).message;
    console.error(`[worker] heartbeat failed: ${lastError}`);
  }
}

async function handleJob(job: NonNullable<Awaited<ReturnType<typeof claimJob>>>): Promise<string> {
  switch (job.type) {
    case "monitor.check":
      return runMonitorCheckJob(job.payload);
    case "alert.notify": {
      try {
        await dispatchAlert(job.payload as Parameters<typeof dispatchAlert>[0]);
        return "alert dispatched";
      } catch (error) {
        // An incident can be removed by test-data cleanup or a deliberate
        // retention operation after the alert was queued. Retrying cannot
        // succeed, so acknowledge and move on instead of filling the failed
        // queue forever.
        if (error instanceof Error && /incident not found/i.test(error.message)) {
          return "skipped: incident no longer exists";
        }
        throw error;
      }
    }
    case "incident.reminder": {
      const count = await runIncidentReminders();
      return `reminders dispatched: ${count}`;
    }
    case "aggregate.rollup": {
      const result = await rollupAggregates();
      return `rollups hourly=${result.hourly} daily=${result.daily}`;
    }
    case "retention.cleanup": {
      const result = await cleanupOldData(Number(process.env.RETENTION_DAYS ?? 90));
      await cleanupRateLimits();
      return `retention removed checks=${result.checks} jobs=${result.jobs}`;
    }
    case "sla.scan": {
      const count = await runSlaScan();
      return `sla scans dispatched: ${count}`;
    }
    default:
      throw new Error(`Unknown job type: ${job.type}`);
  }
}

async function consumeLoop(index: number) {
  let idleDelay = 300;
  while (!stopping) {
    let job: Awaited<ReturnType<typeof claimJob>> = null;
    try {
      job = await claimJob(WORKER_ID, 180_000);
      if (!job) {
        idleDelay = Math.min(2000, idleDelay + 100);
        await sleep(idleDelay);
        continue;
      }
      idleDelay = 300;
      activeJobs += 1;
      const started = Date.now();
      try {
        const result = await handleJob(job);
        await completeJob(job.id);
        jobsProcessed += 1;
        lastError = null;
        log(`job ${job.type} #${job.attempts} done in ${Date.now() - started}ms`, {
          worker: index,
          result: result.slice(0, 240),
        });
      } catch (error) {
        const message = error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : String(error);
        lastError = message.slice(0, 1000);
        await failJob(job, message);
        console.error(`[worker] job ${job.type} failed: ${message}`);
      } finally {
        activeJobs -= 1;
      }
    } catch (error) {
      lastError = (error as Error).message;
      console.error("[worker] consumer error", error);
      await sleep(2000);
    }
  }
}

async function schedulerLoop() {
  let lastMinute = -1;
  let lastAggregateBucket = -1;
  let lastSlaHour = -1;
  let lastRetentionDay = -1;

  while (!stopping) {
    try {
      const scheduled = await scheduleDueMonitors();
      if (scheduled > 0) log(`scheduled ${scheduled} monitor checks`);

      const now = new Date();
      const minute = Math.floor(now.getTime() / 60_000);
      if (minute !== lastMinute) {
        lastMinute = minute;
        await enqueueJob({
          type: "incident.reminder",
          payload: {},
          dedupeKey: `periodic:reminder:${minute}`,
        });
      }

      const aggregateBucket = Math.floor(now.getTime() / (5 * 60_000));
      if (aggregateBucket !== lastAggregateBucket) {
        lastAggregateBucket = aggregateBucket;
        await enqueueJob({
          type: "aggregate.rollup",
          payload: {},
          dedupeKey: `periodic:aggregate:${aggregateBucket}`,
          runAt: new Date(now.getTime() + 2_000),
        });
      }

      const slaHour = Math.floor(now.getTime() / 3_600_000);
      if (slaHour !== lastSlaHour) {
        lastSlaHour = slaHour;
        await enqueueJob({
          type: "sla.scan",
          payload: {},
          dedupeKey: `periodic:sla:${slaHour}`,
          runAt: new Date(now.getTime() + 5_000),
        });
      }

      const retentionDay = Math.floor(now.getTime() / 86_400_000);
      if (retentionDay !== lastRetentionDay && now.getUTCHours() === 3) {
        lastRetentionDay = retentionDay;
        await enqueueJob({
          type: "retention.cleanup",
          payload: {},
          dedupeKey: `periodic:retention:${retentionDay}`,
        });
      }

      if (minute % 2 === 0) {
        const reaped = await reapStaleJobs();
        if (reaped > 0) log(`reaped ${reaped} stale jobs`);
      }
    } catch (error) {
      lastError = (error as Error).message;
      console.error("[worker] scheduler error", error);
    }
    await sleep(CHECK_INTERVAL);
  }
}

async function heartbeatLoop() {
  while (!stopping) {
    await heartbeat("worker", lastError ? "degraded" : "healthy");
    await heartbeat("scheduler", "healthy");
    await sleep(10_000);
  }
}

async function statusLoop() {
  while (!stopping) {
    await sleep(60_000);
    try {
      const stats = await queueStats();
      log("queue status", { ...stats, active: activeJobs, processed: jobsProcessed });
    } catch {
      // Reported by heartbeat/consumer errors.
    }
  }
}

async function main() {
  log("starting", {
    workerId: WORKER_ID,
    concurrency: CONCURRENCY,
    location: LOCATION,
    platform: process.platform,
    lastHeartbeatAt,
  });
  await getPool().query("SELECT 1");
  await heartbeat("worker");
  await heartbeat("scheduler");

  const loops = [
    schedulerLoop(),
    heartbeatLoop(),
    statusLoop(),
    ...Array.from({ length: CONCURRENCY }, (_, i) => consumeLoop(i)),
  ];

  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    log(`received ${signal}; finishing active jobs`, { activeJobs });
    await Promise.race([Promise.all(loops), sleep(15_000)]);
    try {
      await heartbeat("worker", "offline");
      await heartbeat("scheduler", "offline");
    } catch {
      // ignore
    }
    await getPool().end();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("unhandledRejection", (reason) => {
    lastError = String(reason);
    console.error("[worker] unhandled rejection", reason);
  });
  process.on("uncaughtException", (error) => {
    lastError = error.message;
    console.error("[worker] uncaught exception", error);
  });

  await Promise.all(loops);
}

main().catch((error) => {
  console.error("[worker] fatal", error);
  process.exit(1);
});
