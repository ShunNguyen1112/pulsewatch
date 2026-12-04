import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { monitorStatusHistory, monitors } from "@/db/schema";
import { ApiError, apiError, apiOk, assertSameOrigin, parseJson, requireApiContext } from "@/lib/api";
import { auditFromApi } from "@/lib/audit";

export const runtime = "nodejs";

const schema = z.object({ action: z.enum(["pause", "resume"]) });
type Params = { params: Promise<{ id: string }> };

export async function POST(req: Request, { params }: Params) {
  try {
    assertSameOrigin(req);
    const ctx = await requireApiContext(req, "monitors:update");
    const { id } = await params;
    const input = await parseJson(req, schema);
    const db = getDb();
    const [monitor] = await db
      .select()
      .from(monitors)
      .where(and(eq(monitors.id, id), eq(monitors.workspaceId, ctx.workspace.id), isNull(monitors.deletedAt)))
      .limit(1);
    if (!monitor) throw new ApiError(404, "Monitor not found", "monitor_not_found");

    if (input.action === "pause" && monitor.isPaused) return apiOk({ ok: true, status: "paused" });
    if (input.action === "resume" && !monitor.isPaused) return apiOk({ ok: true, status: monitor.currentStatus });

    const now = new Date();
    await db.transaction(async (tx) => {
      if (input.action === "pause") {
        await tx
          .update(monitorStatusHistory)
          .set({ endedAt: now })
          .where(and(eq(monitorStatusHistory.monitorId, id), isNull(monitorStatusHistory.endedAt)));
        await tx.insert(monitorStatusHistory).values({
          monitorId: id,
          status: "paused",
          startedAt: now,
          reason: "Paused by user",
        });
        await tx
          .update(monitors)
          .set({
            isPaused: true,
            pausedAt: now,
            currentStatus: "paused",
            nextCheckAt: null,
            updatedAt: now,
          })
          .where(eq(monitors.id, id));
      } else {
        await tx
          .update(monitorStatusHistory)
          .set({ endedAt: now })
          .where(and(eq(monitorStatusHistory.monitorId, id), isNull(monitorStatusHistory.endedAt)));
        await tx.insert(monitorStatusHistory).values({
          monitorId: id,
          status: "unknown",
          startedAt: now,
          reason: "Resumed by user",
        });
        await tx
          .update(monitors)
          .set({
            isPaused: false,
            pausedAt: null,
            currentStatus: "unknown",
            consecutiveFailures: 0,
            consecutiveSuccesses: 0,
            firstFailureAt: null,
            nextCheckAt: now,
            updatedAt: now,
          })
          .where(eq(monitors.id, id));
      }
    });

    await auditFromApi(ctx, req, {
      action: input.action === "pause" ? "monitor.paused" : "monitor.resumed",
      entityType: "monitor",
      entityId: id,
      before: { status: monitor.currentStatus, isPaused: monitor.isPaused },
      after: { status: input.action === "pause" ? "paused" : "unknown", isPaused: input.action === "pause" },
    });
    return apiOk({ ok: true, status: input.action === "pause" ? "paused" : "unknown" });
  } catch (error) {
    return apiError(error);
  }
}
