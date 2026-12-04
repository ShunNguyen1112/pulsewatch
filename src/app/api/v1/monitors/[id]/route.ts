import { and, desc, eq, isNull } from "drizzle-orm";
import { getDb } from "@/db";
import { incidents, monitorChecks, monitors } from "@/db/schema";
import { ApiError, apiError, apiOk, requireApiContext } from "@/lib/api";

export const runtime = "nodejs";
type Params = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Params) {
  try {
    const ctx = await requireApiContext(req, "monitors:read");
    const { id } = await params;
    const db = getDb();
    const [monitor] = await db
      .select()
      .from(monitors)
      .where(and(eq(monitors.id, id), eq(monitors.workspaceId, ctx.workspace.id), isNull(monitors.deletedAt)))
      .limit(1);
    if (!monitor) throw new ApiError(404, "Monitor not found", "monitor_not_found");
    const [checks, incidentRows] = await Promise.all([
      db
        .select({
          id: monitorChecks.id,
          status: monitorChecks.status,
          responseTimeMs: monitorChecks.responseTimeMs,
          httpStatusCode: monitorChecks.httpStatusCode,
          errorType: monitorChecks.errorType,
          checkedAt: monitorChecks.checkedAt,
        })
        .from(monitorChecks)
        .where(eq(monitorChecks.monitorId, id))
        .orderBy(desc(monitorChecks.checkedAt))
        .limit(20),
      db
        .select({
          id: incidents.id,
          number: incidents.number,
          status: incidents.status,
          severity: incidents.severity,
          startedAt: incidents.startedAt,
          detectedAt: incidents.detectedAt,
          resolvedAt: incidents.resolvedAt,
          durationSeconds: incidents.durationSeconds,
        })
        .from(incidents)
        .where(eq(incidents.monitorId, id))
        .orderBy(desc(incidents.startedAt))
        .limit(10),
    ]);
    return apiOk({
      data: {
        id: monitor.id,
        name: monitor.name,
        type: monitor.type,
        target: monitor.target,
        intervalSeconds: monitor.intervalSeconds,
        status: monitor.currentStatus,
        lastCheckedAt: monitor.lastCheckedAt,
        lastResponseTimeMs: monitor.lastResponseTimeMs,
        sslExpiresAt: monitor.sslExpiresAt,
        domainExpiresAt: monitor.domainExpiresAt,
        createdAt: monitor.createdAt,
        checks,
        incidents: incidentRows,
      },
    });
  } catch (error) {
    return apiError(error);
  }
}
