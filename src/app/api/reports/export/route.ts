import { apiError, requireApiContext } from "@/lib/api";
import { buildReport } from "@/lib/reports";
import { buildReportCsv, buildReportPdf, buildReportXlsx } from "@/lib/exports";
import type { PeriodKey } from "@/lib/periods";
import { auditFromApi } from "@/lib/audit";

export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    const ctx = await requireApiContext(req, "reports:read");
    const url = new URL(req.url);
    const format = (url.searchParams.get("format") ?? "csv").toLowerCase();
    if (!["csv", "xlsx", "pdf"].includes(format)) {
      return Response.json({ error: "Unsupported export format. Use csv, xlsx or pdf." }, { status: 400 });
    }
    const period = (url.searchParams.get("period") ?? "30d") as PeriodKey;
    const report = await buildReport({
      workspaceId: ctx.workspace.id,
      period,
      from: url.searchParams.get("from") ?? undefined,
      to: url.searchParams.get("to") ?? undefined,
      monitorId: url.searchParams.get("monitorId") ?? undefined,
    });
    const stamp = new Date().toISOString().slice(0, 10);
    const base = `pulsewatch-sla-${report.range.period}-${stamp}`;
    await auditFromApi(ctx, req, {
      action: "report.exported",
      entityType: "report",
      entityId: base,
      metadata: { format, period, monitorId: url.searchParams.get("monitorId"), range: report.range },
    });

    if (format === "csv") {
      return new Response(buildReportCsv(report), {
        headers: {
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": `attachment; filename="${base}.csv"`,
          "cache-control": "no-store",
        },
      });
    }
    if (format === "xlsx") {
      const buffer = await buildReportXlsx(report);
      return new Response(new Uint8Array(buffer), {
        headers: {
          "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "content-disposition": `attachment; filename="${base}.xlsx"`,
          "cache-control": "no-store",
        },
      });
    }
    const pdf = await buildReportPdf(report);
    return new Response(new Uint8Array(pdf), {
      headers: {
        "content-type": "application/pdf",
        "content-disposition": `attachment; filename="${base}.pdf"`,
        "cache-control": "no-store",
      },
    });
  } catch (error) {
    return apiError(error);
  }
}
