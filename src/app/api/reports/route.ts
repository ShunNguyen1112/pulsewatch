import { apiError, apiOk, requireApiContext } from "@/lib/api";
import { buildReport } from "@/lib/reports";
import type { PeriodKey } from "@/lib/periods";

export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    const ctx = await requireApiContext(req, "reports:read");
    const url = new URL(req.url);
    const period = (url.searchParams.get("period") ?? "30d") as PeriodKey;
    const report = await buildReport({
      workspaceId: ctx.workspace.id,
      period,
      from: url.searchParams.get("from") ?? undefined,
      to: url.searchParams.get("to") ?? undefined,
      monitorId: url.searchParams.get("monitorId") ?? undefined,
    });
    return apiOk(report);
  } catch (error) {
    return apiError(error);
  }
}
