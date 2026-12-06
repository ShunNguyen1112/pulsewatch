import { and, eq, isNull } from "drizzle-orm";
import { getDb } from "@/db";
import { monitors } from "@/db/schema";
import { apiError, apiOk, assertSameOrigin, parseJson, requireApiContext } from "@/lib/api";
import { auditFromApi } from "@/lib/audit";
import { bulkMonitorTimeoutSchema } from "@/lib/validation";

export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const ctx = await requireApiContext(req, "monitors:update");
    const input = await parseJson(req, bulkMonitorTimeoutSchema);
    const db = getDb();
    const updated = await db
      .update(monitors)
      .set({ timeoutMs: input.timeoutMs, updatedAt: new Date() })
      .where(and(eq(monitors.workspaceId, ctx.workspace.id), isNull(monitors.deletedAt)))
      .returning({ id: monitors.id });

    await auditFromApi(ctx, req, {
      action: "monitor.bulk_timeout_updated",
      entityType: "workspace",
      entityId: ctx.workspace.id,
      metadata: { timeoutMs: input.timeoutMs, monitorsUpdated: updated.length },
    });

    return apiOk({ updated: updated.length, timeoutMs: input.timeoutMs });
  } catch (error) {
    return apiError(error);
  }
}
