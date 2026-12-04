import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { alertChannels } from "@/db/schema";
import { ApiError, apiError, apiOk, assertSameOrigin, requireApiContext } from "@/lib/api";
import { sendTestNotification } from "@/lib/alerts";
import { auditFromApi } from "@/lib/audit";

export const runtime = "nodejs";
type Params = { params: Promise<{ id: string }> };

export async function POST(req: Request, { params }: Params) {
  try {
    assertSameOrigin(req);
    const ctx = await requireApiContext(req, "channels:manage");
    const { id } = await params;
    const [channel] = await getDb()
      .select({ id: alertChannels.id, name: alertChannels.name })
      .from(alertChannels)
      .where(and(eq(alertChannels.id, id), eq(alertChannels.workspaceId, ctx.workspace.id)))
      .limit(1);
    if (!channel) throw new ApiError(404, "Alert channel not found", "channel_not_found");
    const result = await sendTestNotification(ctx.workspace.id, id);
    await auditFromApi(ctx, req, {
      action: "alert_channel.tested",
      entityType: "alert_channel",
      entityId: id,
      metadata: { success: result.ok, error: result.error ?? null },
    });
    if (!result.ok) return Response.json({ error: result.error ?? "Test failed", code: "test_failed" }, { status: 502 });
    return apiOk({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
