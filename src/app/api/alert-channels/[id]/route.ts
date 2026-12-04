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
type Params = { params: Promise<{ id: string }> };

function mergeSecretConfig(
  oldConfig: Record<string, unknown>,
  inputConfig: Record<string, unknown>,
): Record<string, unknown> {
  const merged = { ...inputConfig };
  for (const key of ["botToken", "secret", "password"]) {
    const value = merged[key];
    if (typeof value === "string" && value.startsWith("••••")) {
      if (oldConfig[key]) merged[key] = oldConfig[key];
      else delete merged[key];
    }
  }
  return merged;
}

export async function PATCH(req: Request, { params }: Params) {
  try {
    assertSameOrigin(req);
    const ctx = await requireApiContext(req, "channels:manage");
    const { id } = await params;
    const existing = (await getDb()
      .select()
      .from(alertChannels)
      .where(and(eq(alertChannels.id, id), eq(alertChannels.workspaceId, ctx.workspace.id)))
      .limit(1))[0];
    if (!existing) throw new ApiError(404, "Alert channel not found", "channel_not_found");
    const input = await parseJson(req, alertChannelInputSchema);
    const oldConfig = decryptJson<Record<string, unknown>>(existing.config);
    const config = mergeSecretConfig(oldConfig, input.config);
    const url = typeof config.webhookUrl === "string" ? config.webhookUrl : typeof config.url === "string" ? config.url : null;
    if (url) {
      try {
        await assertSafeUrl(url);
      } catch (error) {
        throw new ApiError(400, `Webhook URL rejected: ${(error as Error).message}`, "unsafe_webhook");
      }
    }
    const [updated] = await getDb()
      .update(alertChannels)
      .set({
        name: input.name,
        type: input.type,
        config: encryptJson(config),
        isActive: input.isActive,
        updatedAt: new Date(),
      })
      .where(eq(alertChannels.id, id))
      .returning();
    await auditFromApi(ctx, req, {
      action: "alert_channel.updated",
      entityType: "alert_channel",
      entityId: id,
      before: { name: existing.name, type: existing.type, isActive: existing.isActive },
      after: { name: updated.name, type: updated.type, isActive: updated.isActive },
    });
    return apiOk({ channel: redactedChannel(updated) });
  } catch (error) {
    return apiError(error);
  }
}

export async function DELETE(req: Request, { params }: Params) {
  try {
    assertSameOrigin(req);
    const ctx = await requireApiContext(req, "channels:manage");
    const { id } = await params;
    const existing = (await getDb()
      .select()
      .from(alertChannels)
      .where(and(eq(alertChannels.id, id), eq(alertChannels.workspaceId, ctx.workspace.id)))
      .limit(1))[0];
    if (!existing) throw new ApiError(404, "Alert channel not found", "channel_not_found");
    await getDb().delete(alertChannels).where(eq(alertChannels.id, id));
    await auditFromApi(ctx, req, {
      action: "alert_channel.deleted",
      entityType: "alert_channel",
      entityId: id,
      before: { name: existing.name, type: existing.type },
    });
    return apiOk({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
