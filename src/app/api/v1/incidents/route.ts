import { and, count, desc, eq, type SQL } from "drizzle-orm";
import { getDb } from "@/db";
import { incidents, monitors } from "@/db/schema";
import { apiError, apiOk, requireApiContext } from "@/lib/api";

export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    const ctx = await requireApiContext(req, "incidents:read");
    const url = new URL(req.url);
    const page = Math.max(1, Number(url.searchParams.get("page") ?? 1));
    const pageSize = Math.min(100, Math.max(1, Number(url.searchParams.get("pageSize") ?? 25)));
    const status = url.searchParams.get("status");
    const conditions: SQL[] = [eq(incidents.workspaceId, ctx.workspace.id)];
    if (status && ["open", "acknowledged", "resolved"].includes(status)) conditions.push(eq(incidents.status, status as "open"));
    const [rows, total] = await Promise.all([
      getDb()
        .select({
          id: incidents.id,
          number: incidents.number,
          title: incidents.title,
          status: incidents.status,
          severity: incidents.severity,
          monitorId: incidents.monitorId,
          monitorName: monitors.name,
          startedAt: incidents.startedAt,
          detectedAt: incidents.detectedAt,
          resolvedAt: incidents.resolvedAt,
          durationSeconds: incidents.durationSeconds,
          rootCause: incidents.rootCause,
        })
        .from(incidents)
        .innerJoin(monitors, eq(incidents.monitorId, monitors.id))
        .where(and(...conditions))
        .orderBy(desc(incidents.startedAt))
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      getDb().select({ value: count() }).from(incidents).where(and(...conditions)),
    ]);
    return apiOk({ data: rows, meta: { page, pageSize, total: Number(total[0]?.value ?? 0) } });
  } catch (error) {
    return apiError(error);
  }
}
