import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { workspaces } from "@/db/schema";
import { apiError, apiOk, assertSameOrigin, parseJson, requireApiContext } from "@/lib/api";
import { auditFromApi } from "@/lib/audit";
import { workspaceSettingsSchema } from "@/lib/validation";

export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    const ctx = await requireApiContext(req, "workspace:read");
    return apiOk({ workspace: ctx.workspace });
  } catch (error) {
    return apiError(error);
  }
}

export async function PATCH(req: Request) {
  try {
    assertSameOrigin(req);
    const ctx = await requireApiContext(req, "workspace:update");
    const input = await parseJson(req, workspaceSettingsSchema);
    const [before] = await getDb().select().from(workspaces).where(eq(workspaces.id, ctx.workspace.id)).limit(1);
    const [updated] = await getDb()
      .update(workspaces)
      .set({
        name: input.name,
        timezone: input.timezone,
        logoUrl: input.logoUrl || null,
        brandColor: input.brandColor,
        settings: {
          ...before?.settings,
          allowPrivateTargets: input.allowPrivateTargets,
          retentionDays: input.retentionDays,
        },
        updatedAt: new Date(),
      })
      .where(eq(workspaces.id, ctx.workspace.id))
      .returning();
    await auditFromApi(ctx, req, {
      action: "workspace.updated",
      entityType: "workspace",
      entityId: ctx.workspace.id,
      before: { name: before?.name, timezone: before?.timezone },
      after: { name: updated.name, timezone: updated.timezone },
    });
    return apiOk({ workspace: updated });
  } catch (error) {
    return apiError(error);
  }
}
