import { and, eq, isNull } from "drizzle-orm";
import { getDb } from "@/db";
import { monitors } from "@/db/schema";
import { ApiError, apiError, apiOk, assertSameOrigin, requireApiContext } from "@/lib/api";
import { enqueueMonitorCheck } from "@/lib/monitor/scheduler";
import { rateLimit } from "@/lib/rate-limit";
import { auditFromApi } from "@/lib/audit";

export const runtime = "nodejs";
type Params = { params: Promise<{ id: string }> };

export async function POST(req: Request, { params }: Params) {
  try {
    assertSameOrigin(req);
    const ctx = await requireApiContext(req, "monitors:check");
    const { id } = await params;
    const limit = await rateLimit(`manual-check:${ctx.workspace.id}:${id}`, 12, 60);
    if (!limit.allowed) {
      return Response.json(
        { error: "Manual checks are rate limited to 12 per minute per monitor", code: "rate_limited" },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } },
      );
    }
    const db = getDb();
    const [monitor] = await db
      .select()
      .from(monitors)
      .where(and(eq(monitors.id, id), eq(monitors.workspaceId, ctx.workspace.id), isNull(monitors.deletedAt)))
      .limit(1);
    if (!monitor) throw new ApiError(404, "Monitor not found", "monitor_not_found");
    if (monitor.isPaused) throw new ApiError(409, "Resume the monitor before checking it", "monitor_paused");

    const jobId = await enqueueMonitorCheck({
      monitorId: monitor.id,
      workspaceId: ctx.workspace.id,
      kind: "manual",
    });
    await auditFromApi(ctx, req, {
      action: "monitor.check_requested",
      entityType: "monitor",
      entityId: monitor.id,
      metadata: { jobId },
    });
    return apiOk({ ok: true, jobId, message: "Check queued" }, { status: 202 });
  } catch (error) {
    return apiError(error);
  }
}
