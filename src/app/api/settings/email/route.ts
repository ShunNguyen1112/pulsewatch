import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { workspaceEmailSettings } from "@/db/schema";
import { apiError, apiOk, assertSameOrigin, parseJson, requireApiContext } from "@/lib/api";
import { auditFromApi } from "@/lib/audit";
import { encryptSecret } from "@/lib/crypto";
import { getWorkspaceEmailStatus } from "@/lib/workspace-email";
import { workspaceEmailSettingsSchema } from "@/lib/validation";

export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    const ctx = await requireApiContext(req, "workspace:update");
    return apiOk({ email: await getWorkspaceEmailStatus(ctx.workspace.id) });
  } catch (error) {
    return apiError(error);
  }
}

export async function PATCH(req: Request) {
  try {
    assertSameOrigin(req);
    const ctx = await requireApiContext(req, "workspace:update");
    const input = await parseJson(req, workspaceEmailSettingsSchema);
    const db = getDb();
    const [existing] = await db
      .select()
      .from(workspaceEmailSettings)
      .where(eq(workspaceEmailSettings.workspaceId, ctx.workspace.id))
      .limit(1);

    const now = new Date();
    const nextKey = input.clearApiKey
      ? null
      : input.resendApiKey
        ? encryptSecret(input.resendApiKey)
        : existing?.resendApiKey ?? null;
    const keyChanged = Boolean(input.resendApiKey || input.clearApiKey);
    const nextFrom =
      input.resendFromEmail !== undefined
        ? input.resendFromEmail.trim() || null
        : existing?.resendFromEmail ?? null;

    await db
      .insert(workspaceEmailSettings)
      .values({
        workspaceId: ctx.workspace.id,
        resendApiKey: nextKey,
        resendFromEmail: nextFrom,
        resendKeyUpdatedAt: keyChanged ? now : existing?.resendKeyUpdatedAt ?? null,
        resendLastError: keyChanged ? null : existing?.resendLastError ?? null,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: workspaceEmailSettings.workspaceId,
        set: {
          resendApiKey: nextKey,
          resendFromEmail: nextFrom,
          resendKeyUpdatedAt: keyChanged ? now : existing?.resendKeyUpdatedAt ?? null,
          resendLastError: keyChanged ? null : existing?.resendLastError ?? null,
          updatedAt: now,
        },
      });

    await auditFromApi(ctx, req, {
      action: "workspace.email_updated",
      entityType: "workspace",
      entityId: ctx.workspace.id,
      metadata: {
        resendConfigured: Boolean(nextKey),
        keyChanged,
        fromEmail: nextFrom,
      },
    });

    return apiOk({ email: await getWorkspaceEmailStatus(ctx.workspace.id) });
  } catch (error) {
    return apiError(error);
  }
}
