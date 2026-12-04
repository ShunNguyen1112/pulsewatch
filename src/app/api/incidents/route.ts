import { and, count, desc, eq, gte, ilike, lte, or, type SQL } from "drizzle-orm";
import { getDb } from "@/db";
import { incidents, monitors } from "@/db/schema";
import { apiError, apiOk, requireApiContext } from "@/lib/api";
import { toCsv } from "@/lib/utils";

export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    const ctx = await requireApiContext(req, "incidents:read");
    const url = new URL(req.url);
    const page = Math.max(1, Number(url.searchParams.get("page") ?? 1));
    const pageSize = Math.min(200, Math.max(1, Number(url.searchParams.get("pageSize") ?? 25)));
    const status = url.searchParams.get("status");
    const severity = url.searchParams.get("severity");
    const rootCause = url.searchParams.get("rootCause");
    const monitorId = url.searchParams.get("monitorId");
    const search = url.searchParams.get("q");
    const from = url.searchParams.get("from");
    const to = url.searchParams.get("to");
    const format = url.searchParams.get("format");

    const conditions: SQL[] = [eq(incidents.workspaceId, ctx.workspace.id)];
    if (status && ["open", "acknowledged", "resolved"].includes(status)) {
      conditions.push(eq(incidents.status, status as "open"));
    }
    if (severity && ["p1", "p2", "p3", "p4"].includes(severity)) {
      conditions.push(eq(incidents.severity, severity as "p1"));
    }
    if (rootCause) conditions.push(eq(incidents.rootCause, rootCause as "unknown"));
    if (monitorId) conditions.push(eq(incidents.monitorId, monitorId));
    if (from) conditions.push(gte(incidents.startedAt, new Date(from)));
    if (to) conditions.push(lte(incidents.startedAt, new Date(to)));
    if (search) {
      const like = `%${search.slice(0, 100)}%`;
      conditions.push(or(ilike(incidents.title, like), ilike(monitors.name, like))!);
    }

    const select = {
      id: incidents.id,
      number: incidents.number,
      title: incidents.title,
      summary: incidents.summary,
      status: incidents.status,
      severity: incidents.severity,
      startedAt: incidents.startedAt,
      detectedAt: incidents.detectedAt,
      acknowledgedAt: incidents.acknowledgedAt,
      resolvedAt: incidents.resolvedAt,
      durationSeconds: incidents.durationSeconds,
      rootCause: incidents.rootCause,
      downtimeClassification: incidents.downtimeClassification,
      errorType: incidents.errorType,
      monitorId: incidents.monitorId,
      monitorName: monitors.name,
      monitorType: monitors.type,
      monitorTarget: monitors.target,
    };

    if (format === "csv") {
      const rows = await getDb()
        .select(select)
        .from(incidents)
        .innerJoin(monitors, eq(incidents.monitorId, monitors.id))
        .where(and(...conditions))
        .orderBy(desc(incidents.startedAt))
        .limit(10_000);
      const csv = toCsv(
        rows.map((r) => ({
          incident_id: `INC-${r.number}`,
          monitor: r.monitorName,
          status: r.status,
          severity: r.severity,
          started_at: new Date(r.startedAt).toISOString(),
          detected_at: new Date(r.detectedAt).toISOString(),
          acknowledged_at: r.acknowledgedAt ? new Date(r.acknowledgedAt).toISOString() : "",
          resolved_at: r.resolvedAt ? new Date(r.resolvedAt).toISOString() : "",
          duration_seconds: r.durationSeconds ?? "",
          root_cause: r.rootCause,
          classification: r.downtimeClassification,
          error_type: r.errorType ?? "",
        })),
        [
          "incident_id",
          "monitor",
          "status",
          "severity",
          "started_at",
          "detected_at",
          "acknowledged_at",
          "resolved_at",
          "duration_seconds",
          "root_cause",
          "classification",
          "error_type",
        ],
      );
      return new Response(csv, {
        headers: {
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": `attachment; filename="incidents-${new Date().toISOString().slice(0, 10)}.csv"`,
          "cache-control": "no-store",
        },
      });
    }

    const [rows, totalResult, summary] = await Promise.all([
      getDb()
        .select(select)
        .from(incidents)
        .innerJoin(monitors, eq(incidents.monitorId, monitors.id))
        .where(and(...conditions))
        .orderBy(desc(incidents.startedAt))
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      getDb()
        .select({ value: count() })
        .from(incidents)
        .innerJoin(monitors, eq(incidents.monitorId, monitors.id))
        .where(and(...conditions)),
      getDb()
        .select({ status: incidents.status, value: count() })
        .from(incidents)
        .where(eq(incidents.workspaceId, ctx.workspace.id))
        .groupBy(incidents.status),
    ]);

    return apiOk({
      incidents: rows,
      pagination: {
        page,
        pageSize,
        total: Number(totalResult[0]?.value ?? 0),
        totalPages: Math.max(1, Math.ceil(Number(totalResult[0]?.value ?? 0) / pageSize)),
      },
      summary: Object.fromEntries(summary.map((s) => [s.status, Number(s.value)])),
    });
  } catch (error) {
    return apiError(error);
  }
}
