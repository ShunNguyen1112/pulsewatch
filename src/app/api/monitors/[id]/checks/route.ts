import { and, count, desc, eq, gte, isNull, lte, type SQL } from "drizzle-orm";
import { getDb } from "@/db";
import { monitorChecks, monitors } from "@/db/schema";
import { ApiError, apiError, apiOk, requireApiContext } from "@/lib/api";
import { toCsv } from "@/lib/utils";

export const runtime = "nodejs";
type Params = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Params) {
  try {
    const ctx = await requireApiContext(req, "monitors:read");
    const { id } = await params;
    const db = getDb();
    const [monitor] = await db
      .select({ id: monitors.id, name: monitors.name })
      .from(monitors)
      .where(and(eq(monitors.id, id), eq(monitors.workspaceId, ctx.workspace.id)))
      .limit(1);
    if (!monitor) throw new ApiError(404, "Monitor not found", "monitor_not_found");

    const url = new URL(req.url);
    const page = Math.max(1, Number(url.searchParams.get("page") ?? 1));
    const pageSize = Math.min(200, Math.max(1, Number(url.searchParams.get("pageSize") ?? 50)));
    const status = url.searchParams.get("status");
    const format = url.searchParams.get("format");
    const fromParam = url.searchParams.get("from");
    const toParam = url.searchParams.get("to");
    const from = fromParam ? new Date(fromParam) : new Date(Date.now() - 24 * 3600_000);
    const to = toParam ? new Date(toParam) : new Date();
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
      throw new ApiError(400, "Invalid date range", "invalid_date");
    }
    const conditions: SQL[] = [
      eq(monitorChecks.monitorId, id),
      gte(monitorChecks.checkedAt, from),
      lte(monitorChecks.checkedAt, to),
    ];
    if (status && ["up", "down", "degraded", "maintenance", "unknown"].includes(status)) {
      conditions.push(eq(monitorChecks.status, status as "up"));
    }

    if (format === "csv") {
      const rows = await db
        .select()
        .from(monitorChecks)
        .where(and(...conditions))
        .orderBy(desc(monitorChecks.checkedAt))
        .limit(10_000);
      const csv = toCsv(
        rows.map((r) => ({
          checked_at: new Date(r.checkedAt).toISOString(),
          status: r.status,
          http_status: r.httpStatusCode ?? "",
          response_ms: r.responseTimeMs ?? "",
          error_type: r.errorType ?? "",
          error_message: r.errorMessage ?? "",
          location: r.location,
          kind: r.checkKind,
          engine_error: r.isEngineError,
        })),
        ["checked_at", "status", "http_status", "response_ms", "error_type", "error_message", "location", "kind", "engine_error"],
      );
      return new Response(csv, {
        headers: {
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": `attachment; filename="${monitor.name.replace(/[^a-z0-9-_]+/gi, "-")}-checks.csv"`,
          "cache-control": "no-store",
        },
      });
    }

    const [rows, totalResult] = await Promise.all([
      db
        .select({
          id: monitorChecks.id,
          status: monitorChecks.status,
          checkKind: monitorChecks.checkKind,
          responseTimeMs: monitorChecks.responseTimeMs,
          httpStatusCode: monitorChecks.httpStatusCode,
          errorType: monitorChecks.errorType,
          errorMessage: monitorChecks.errorMessage,
          location: monitorChecks.location,
          isEngineError: monitorChecks.isEngineError,
          engineDurationMs: monitorChecks.engineDurationMs,
          checkedAt: monitorChecks.checkedAt,
        })
        .from(monitorChecks)
        .where(and(...conditions))
        .orderBy(desc(monitorChecks.checkedAt))
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      db.select({ value: count() }).from(monitorChecks).where(and(...conditions)),
    ]);

    return apiOk({
      checks: rows,
      pagination: {
        page,
        pageSize,
        total: Number(totalResult[0]?.value ?? 0),
        totalPages: Math.max(1, Math.ceil(Number(totalResult[0]?.value ?? 0) / pageSize)),
      },
      range: { from: from.toISOString(), to: to.toISOString() },
    });
  } catch (error) {
    return apiError(error);
  }
}
