import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { workspaceInvites } from "@/db/schema";
import { ApiError, apiError, apiOk, assertSameOrigin, requireApiContext } from "@/lib/api";
import { auditFromApi } from "@/lib/audit";

export const runtime = "nodejs";
type Params = { params: Promise<{ id: string }> };

export async function DELETE(req: Request, { params }: Params) {
  try {
    assertSameOrigin(req);
    const ctx = await requireApiContext(req, "members:invite");
    const { id } = await params;
    const [invite] = await getDb()
      .select()
      .from(workspaceInvites)
      .where(and(eq(workspaceInvites.id, id), eq(workspaceInvites.workspaceId, ctx.workspace.id)))
      .limit(1);
    if (!invite) throw new ApiError(404, "Invitation not found", "invite_not_found");
    await getDb()
      .update(workspaceInvites)
      .set({ status: "revoked" })
      .where(eq(workspaceInvites.id, id));
    await auditFromApi(ctx, req, {
      action: "invite.revoked",
      entityType: "workspace_invite",
      entityId: id,
      before: { email: invite.email, status: invite.status },
    });
    return apiOk({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
