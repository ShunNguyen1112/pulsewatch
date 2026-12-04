import { and, eq, isNull } from "drizzle-orm";
import { getDb } from "@/db";
import { incidents, monitorGroups, monitors, slaPolicies } from "@/db/schema";
import { evaluateSla } from "@/lib/stats";
import { enqueueJob } from "@/lib/queue";
import { slaPeriodRange } from "@/lib/periods";

/**
 * Hourly SLA scan. Sends at most one SLA breach alert per policy per day and
 * only when there is enough monitored time to make a real determination.
 */
export async function runSlaScan(): Promise<number> {
  const db = getDb();
  const policies = await db
    .select({ policy: slaPolicies, monitor: monitors, group: monitorGroups })
    .from(slaPolicies)
    .leftJoin(monitors, eq(slaPolicies.monitorId, monitors.id))
    .leftJoin(monitorGroups, eq(slaPolicies.monitorGroupId, monitorGroups.id))
    .where(eq(slaPolicies.isActive, true))
    .limit(250);

  let dispatched = 0;
  for (const { policy, monitor, group } of policies) {
    const range = slaPeriodRange(policy.period);
    const evaluation = await evaluateSla(policy, range.from, range.to);
    if (!evaluation || evaluation.status !== "failed") continue;
    if (evaluation.monitoredSeconds < 300) continue;

    let targetMonitorId = monitor?.id ?? null;
    if (!targetMonitorId && policy.monitorGroupId) {
      const [member] = await db
        .select({ id: monitors.id })
        .from(monitors)
        .where(
          and(
            eq(monitors.workspaceId, policy.workspaceId),
            eq(monitors.groupId, policy.monitorGroupId),
            isNull(monitors.deletedAt),
          ),
        )
        .limit(1);
      targetMonitorId = member?.id ?? null;
    }
    if (!targetMonitorId) continue;

    const day = new Date().toISOString().slice(0, 10);
    const scopeLabel = group?.name ? `group ${group.name}` : monitor?.name ?? "monitor";
    const jobId = await enqueueJob({
      type: "alert.notify",
      payload: {
        monitorId: targetMonitorId,
        event: "sla_breached",
        message: `${scopeLabel}: adjusted uptime ${evaluation.adjustedUptime?.toFixed(3)}% is below target ${evaluation.targetPercent}%.`,
      },
      dedupeKey: `sla:${policy.id}:${day}`,
    });
    if (jobId) dispatched += 1;
  }
  return dispatched;
}
