import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { monitorChecks, monitors } from "@/db/schema";
import { executeCheck } from "@/lib/monitor/checker";
import { applyCheckOutcome } from "@/lib/monitor/state";
import { getActiveMaintenanceForMonitor } from "@/lib/maintenance";
import { getEnv } from "@/lib/env";
import type { CheckKind } from "@/lib/monitor/types";

export async function runMonitorCheckJob(payload: Record<string, unknown>): Promise<string> {
  const monitorId = String(payload.monitorId ?? "");
  if (!monitorId) throw new Error("monitor.check job is missing monitorId");
  const kind = (payload.kind as CheckKind) ?? "scheduled";
  const db = getDb();
  const [monitor] = await db.select().from(monitors).where(eq(monitors.id, monitorId)).limit(1);
  if (!monitor || monitor.deletedAt) return "skipped: monitor not found";

  const maintenance = await getActiveMaintenanceForMonitor(monitor.workspaceId, monitor.id, new Date());
  const started = performance.now();
  const outcome = await executeCheck(monitor, maintenance);
  const engineDuration = Math.round(performance.now() - started);
  const checkedAt = new Date();

  await db.insert(monitorChecks).values({
    monitorId: monitor.id,
    workspaceId: monitor.workspaceId,
    status: maintenance ? "maintenance" : outcome.isEngineError ? "unknown" : outcome.status,
    checkKind: kind,
    responseTimeMs: outcome.responseTimeMs,
    httpStatusCode: outcome.httpStatusCode,
    errorType: outcome.errorType,
    errorMessage: outcome.errorMessage,
    location: getEnv().WORKER_LOCATION,
    isEngineError: outcome.isEngineError,
    engineDurationMs: engineDuration,
    metadata: outcome.metadata,
    checkedAt,
  });

  const result = await applyCheckOutcome({
    monitorId: monitor.id,
    workspaceId: monitor.workspaceId,
    checkedAt,
    kind,
    outcome,
    maintenance,
  });

  const details = [];
  if (result.transitioned) details.push(`${result.previousStatus}→${result.status}`);
  if (result.incidentCreated) details.push(`incident #${result.incidentCreated.number} opened`);
  if (result.incidentResolved) details.push(`incident #${result.incidentResolved.number} resolved`);
  if (outcome.isEngineError) details.push("engine error (monitor state unchanged)");
  return `checked ${monitor.name}: ${outcome.isEngineError ? "unknown" : outcome.status}${details.length ? ` (${details.join(", ")})` : ""}`;
}
