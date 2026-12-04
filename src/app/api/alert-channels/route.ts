import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { alertChannels } from "@/db/schema";
import { ApiError, apiError, apiOk, assertSameOrigin, parseJson, requireApiContext } from "@/lib/api";
import { auditFromApi } from "@/lib/audit";
import { decryptJson, encryptJson } from "@/lib/crypto";
import { alertChannelInputSchema } from "@/lib/validation";
import { assertSafeUrl } from "@/lib/ssrf";
import { redactedChannel } from "@/lib/channel-service";

export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    const ctx = await requireApiContext(req, "channels:read");
    const rows = await getDb()
      .select()
      .from(alertChannels)
      .where(eq(alertChannels.workspaceId, ctx.workspace.id))
      .orderBy(alertChannels.createdAt);
    return apiOk({ channels: rows.map(redactedChannel) });
  } catch (error) {
    return apiError(error);
  }
}

async function validateWebhook(config: Record<string, unknown>) {
  const url = typeof config.webhookUrl === "string" ? config.webhookUrl : typeof config.url === "string" ? config.url : null;
  if (!url) return;
  try {
    await assertSafeUrl(url);
  } catch (error) {
    throw new ApiError(400, `Webhook URL rejected: ${(error as Error).message}`, "unsafe_webhook");
  }
}

export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const ctx = await requireApiContext(req, "channels:manage");
    const input = await parseJson(req, alertChannelInputSchema);
    await validateWebhook(input.config);
    const [channel] = await getDb()
      .insert(alertChannels)
      .values({
        workspaceId: ctx.workspace.id,
        name: input.name,
        type: input.type,
        config: encryptJson(input.config),
        isActive: input.isActive,
        createdBy: ctx.actorId,
      })
      .returning();
    await auditFromApi(ctx, req, {
      action: "alert_channel.created",
      entityType: "alert_channel",
      entityId: channel.id,
      after: { name: channel.name, type: channel.type, isActive: channel.isActive },
    });
    return apiOk({ channel: redactedChannel(channel) }, { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}
