import { and, desc, eq, isNull, ne } from "drizzle-orm";
import { getDb } from "@/db";
import {
  incidentEvents,
  incidents,
  monitorStatusHistory,
  monitors,
  type Incident,
  type Monitor,
  type MonitorStatus,
} from "@/db/schema";
import { enqueueJob } from "@/lib/queue";
import type { CheckOutcome } from "@/lib/monitor/checker";
import type { ActiveMaintenance } from "@/lib/maintenance";
import type { CheckKind } from "@/lib/monitor/types";
import type { Database } from "@/db";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

export type ApplyResult = {
  monitor: Monitor;
  previousStatus: MonitorStatus;
  status: MonitorStatus;
  incidentCreated: Incident | null;
  incidentResolved: Incident | null;
  alertJobs: string[];
  transitioned: boolean;
};

function historyIncidentId(status: MonitorStatus, incidentId: string | null): string | null {
  return status === "down" ? incidentId : null;
}

async function closeOpenInterval(tx: Tx, monitorId: string, at: Date) {
  await tx
    .update(monitorStatusHistory)
    .set({ endedAt: at })
    .where(and(eq(monitorStatusHistory.monitorId, monitorId), isNull(monitorStatusHistory.endedAt)));
}

/**
 * Applies a check outcome to monitor state, status history and incidents inside
 * one row-locked transaction. Engine errors never increment failure counters.
 */
export async function applyCheckOutcome(input: {
  monitorId: string;
  workspaceId: string;
  checkedAt: Date;
  kind: CheckKind;
  outcome: CheckOutcome;
  maintenance: ActiveMaintenance | null;
}): Promise<ApplyResult> {
  const db = getDb();
  const alertJobs: string[] = [];

  const result = await db.transaction(async (tx) => {
    const [monitor] = await tx.select().from(monitors).where(eq(monitors.id, input.monitorId)).limit(1).for("update");
    if (!monitor || monitor.deletedAt) {
      throw new Error("Monitor no longer exists");
    }

    const previousStatus = monitor.currentStatus;
    const now = input.checkedAt;

    // Paused monitors can be manually tested, but their status must stay paused.
    if (monitor.isPaused) {
      const [updated] = await tx
        .update(monitors)
        .set({ lastCheckedAt: now, lastResponseTimeMs: input.outcome.responseTimeMs, updatedAt: now })
        .where(eq(monitors.id, monitor.id))
        .returning();
      return { monitor: updated!, previousStatus, status: previousStatus, incidentCreated: null, incidentResolved: null, transitioned: false };
    }

    const sslExpiresAt = input.outcome.sslExpiresAt ?? monitor.sslExpiresAt;
    const domainExpiresAt = input.outcome.domainExpiresAt ?? monitor.domainExpiresAt;

    if (input.outcome.isEngineError) {
      const [updated] = await tx
        .update(monitors)
        .set({
          lastCheckedAt: now,
          lastResponseTimeMs: input.outcome.responseTimeMs,
          sslExpiresAt,
          domainExpiresAt,
          updatedAt: now,
        })
        .where(eq(monitors.id, monitor.id))
        .returning();
      return { monitor: updated!, previousStatus, status: previousStatus, incidentCreated: null, incidentResolved: null, transitioned: false };
    }

    const isMaintenance = Boolean(input.maintenance);
    const succeeded = input.outcome.status === "up" || input.outcome.status === "degraded";
    const failed = input.outcome.status === "down";
    const nextFailures = failed ? monitor.consecutiveFailures + 1 : 0;
    const nextSuccesses = succeeded ? monitor.consecutiveSuccesses + 1 : 0;
    const firstFailureAt = failed ? monitor.firstFailureAt ?? now : null;

    let nextStatus: MonitorStatus = monitor.currentStatus;
    const [openIncident] = await tx
      .select()
      .from(incidents)
      .where(and(eq(incidents.monitorId, monitor.id), ne(incidents.status, "resolved")))
      .orderBy(desc(incidents.startedAt))
      .limit(1);

    if (isMaintenance) {
      nextStatus = "maintenance";
    } else if (succeeded) {
      if (openIncident || monitor.currentStatus === "down") {
        nextStatus = nextSuccesses >= monitor.recoveryThreshold ? "up" : "down";
      } else if (input.outcome.status === "degraded") {
        nextStatus = "degraded";
      } else {
        nextStatus = "up";
      }
    } else if (failed) {
      if (monitor.currentStatus === "down") {
        nextStatus = "down";
      } else if (nextFailures >= monitor.failureThreshold) {
        nextStatus = "down";
      } else {
        nextStatus = "degraded";
      }
    }

    // A monitor that was in maintenance but remains in maintenance keeps its state.
    if (isMaintenance && nextStatus !== "maintenance") nextStatus = "maintenance";

    let incidentCreated: Incident | null = null;
    let incidentResolved: Incident | null = null;
    let newIncidentId: string | null = openIncident?.id ?? null;

    if (nextStatus === "down" && !isMaintenance && !openIncident) {
      const [incident] = await tx
        .insert(incidents)
        .values({
          workspaceId: monitor.workspaceId,
          monitorId: monitor.id,
          status: "open",
          severity: "p2",
          title: `${monitor.name} is down`,
          summary: input.outcome.errorMessage ?? "The monitor failed its health check",
          startedAt: firstFailureAt ?? now,
          detectedAt: now,
          errorType: input.outcome.errorType,
          rootCause: "unknown",
          downtimeClassification: "unknown",
          isPublic: true,
        })
        .returning();
      incidentCreated = incident;
      newIncidentId = incident.id;
      await tx.insert(incidentEvents).values({
        incidentId: incident.id,
        type: "detected",
        message: `Health check failed and the failure threshold was reached. ${input.outcome.errorMessage ?? ""}`.trim(),
        isPublic: false,
        metadata: {
          monitorType: monitor.type,
          errorType: input.outcome.errorType,
          checkId: input.kind,
        },
      });
    }

    if (nextStatus === "up" && openIncident && nextSuccesses >= monitor.recoveryThreshold) {
      const duration = Math.max(0, Math.round((now.getTime() - new Date(openIncident.startedAt).getTime()) / 1000));
      const [resolved] = await tx
        .update(incidents)
        .set({
          status: "resolved",
          resolvedAt: now,
          durationSeconds: duration,
          resolutionNotes:
            openIncident.resolutionNotes ??
            `Automatically recovered after ${nextSuccesses} consecutive successful checks.`,
          updatedAt: now,
        })
        .where(eq(incidents.id, openIncident.id))
        .returning();
      incidentResolved = resolved ?? null;
      newIncidentId = null;
      await tx.insert(incidentEvents).values({
        incidentId: openIncident.id,
        type: "recovered",
        message: `Recovered after ${nextSuccesses} consecutive successful checks.`,
        isPublic: true,
        metadata: { durationSeconds: duration, responseTimeMs: input.outcome.responseTimeMs },
      });
    }

    const statusChanged = nextStatus !== monitor.currentStatus;
    if (statusChanged) {
      await closeOpenInterval(tx, monitor.id, now);
      await tx.insert(monitorStatusHistory).values({
        monitorId: monitor.id,
        status: nextStatus,
        startedAt: now,
        reason: isMaintenance
          ? `Maintenance: ${input.maintenance?.name ?? "window"}`
          : input.outcome.errorMessage ?? undefined,
        incidentId: historyIncidentId(nextStatus, newIncidentId),
        isMaintenance,
      });
    } else {
      const [existing] = await tx
        .select({ id: monitorStatusHistory.id })
        .from(monitorStatusHistory)
        .where(and(eq(monitorStatusHistory.monitorId, monitor.id), isNull(monitorStatusHistory.endedAt)))
        .limit(1);
      if (!existing) {
        await tx.insert(monitorStatusHistory).values({
          monitorId: monitor.id,
          status: nextStatus,
          startedAt: now,
          reason: isMaintenance ? `Maintenance: ${input.maintenance?.name ?? "window"}` : undefined,
          incidentId: historyIncidentId(nextStatus, newIncidentId),
          isMaintenance,
        });
      }
    }

    // Once a downtime incident is open, keep its pointer on the open interval.
    if (nextStatus === "down" && newIncidentId) {
      await tx
        .update(monitorStatusHistory)
        .set({ incidentId: newIncidentId })
        .where(and(eq(monitorStatusHistory.monitorId, monitor.id), isNull(monitorStatusHistory.endedAt)));
    }

    const [updated] = await tx
      .update(monitors)
      .set({
        currentStatus: nextStatus,
        statusChangedAt: statusChanged ? now : monitor.statusChangedAt,
        lastCheckedAt: now,
        lastResponseTimeMs: input.outcome.responseTimeMs,
        consecutiveFailures: isMaintenance ? 0 : nextFailures,
        consecutiveSuccesses: isMaintenance ? 0 : nextSuccesses,
        firstFailureAt: isMaintenance ? null : firstFailureAt,
        lastFailureAt: failed && !isMaintenance ? now : monitor.lastFailureAt,
        sslExpiresAt,
        domainExpiresAt,
        updatedAt: now,
      })
      .where(eq(monitors.id, monitor.id))
      .returning();

    return {
      monitor: updated!,
      previousStatus,
      status: nextStatus,
      incidentCreated,
      incidentResolved,
      transitioned: statusChanged,
    };
  });

  // Queue alerts only after the transaction commits.
  if (result.incidentCreated) {
    const event = result.monitor.type === "heartbeat" ? "heartbeat_missing" : "monitor_down";
    const jobId = await enqueueJob({
      type: "alert.notify",
      payload: { incidentId: result.incidentCreated.id, event },
      dedupeKey: `alert:${result.incidentCreated.id}:${event}`,
    });
    if (jobId) alertJobs.push(jobId);
  }
  if (result.incidentResolved) {
    const jobId = await enqueueJob({
      type: "alert.notify",
      payload: { incidentId: result.incidentResolved.id, event: "monitor_recovered" },
      dedupeKey: `alert:${result.incidentResolved.id}:monitor_recovered`,
    });
    if (jobId) alertJobs.push(jobId);
  }
  if (
    !result.status.endsWith("maintenance") &&
    result.monitor.type !== "heartbeat" &&
    result.monitor.responseTimeThresholdMs &&
    input.outcome.responseTimeMs &&
    input.outcome.responseTimeMs > result.monitor.responseTimeThresholdMs &&
    !input.outcome.isEngineError
  ) {
    const bucket = Math.floor(input.checkedAt.getTime() / (30 * 60_000));
    const jobId = await enqueueJob({
      type: "alert.notify",
      payload: { monitorId: result.monitor.id, event: "high_response_time", responseTimeMs: input.outcome.responseTimeMs },
      dedupeKey: `alert:high:${result.monitor.id}:${bucket}`,
    });
    if (jobId) alertJobs.push(jobId);
  }
  if (result.monitor.type === "ssl" && result.monitor.sslExpiresAt) {
    const days = (new Date(result.monitor.sslExpiresAt).getTime() - Date.now()) / 86_400_000;
    const warnDays = Number(result.monitor.config?.warnDays ?? 30);
    if (days <= warnDays) {
      const bucket = Math.floor(Date.now() / (24 * 3600_000));
      const jobId = await enqueueJob({
        type: "alert.notify",
        payload: { monitorId: result.monitor.id, event: "ssl_expiring" },
        dedupeKey: `alert:ssl:${result.monitor.id}:${bucket}`,
      });
      if (jobId) alertJobs.push(jobId);
    }
  }
  if (result.monitor.type === "domain" && result.monitor.domainExpiresAt) {
    const days = (new Date(result.monitor.domainExpiresAt).getTime() - Date.now()) / 86_400_000;
    const warnDays = Number(result.monitor.config?.warnDays ?? 30);
    if (days <= warnDays) {
      const bucket = Math.floor(Date.now() / (24 * 3600_000));
      const jobId = await enqueueJob({
        type: "alert.notify",
        payload: { monitorId: result.monitor.id, event: "domain_expiring" },
        dedupeKey: `alert:domain:${result.monitor.id}:${bucket}`,
      });
      if (jobId) alertJobs.push(jobId);
    }
  }

  // A failed first attempt triggers an explicit confirmation check.
  if (
    result.status === "degraded" &&
    result.monitor.consecutiveFailures === 1 &&
    input.kind === "scheduled" &&
    result.monitor.type !== "heartbeat"
  ) {
    const id = await enqueueJob({
      type: "monitor.check",
      payload: {
        monitorId: result.monitor.id,
        workspaceId: result.monitor.workspaceId,
        kind: "confirmation",
      },
      runAt: new Date(Date.now() + 5_000),
      dedupeKey: `confirm:${result.monitor.id}:${input.checkedAt.getTime()}`,
    });
    if (id) alertJobs.push(id);
  }

  return { ...result, alertJobs };
}
