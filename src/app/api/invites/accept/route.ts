import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { workspaceInvites, workspaceMembers } from "@/db/schema";
import { ApiError, apiError, apiOk, assertSameOrigin, parseJson } from "@/lib/api";
import { getSessionUser } from "@/lib/session";
import { sha256 } from "@/lib/crypto";
import { audit } from "@/lib/audit";

export const runtime = "nodejs";

const schema = z.object({ token: z.string().min(10).max(200) });

export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const user = await getSessionUser();
    if (!user) throw new ApiError(401, "Sign in to accept this invitation", "unauthenticated");
    const { token } = await parseJson(req, schema);
    const db = getDb();
    const [invite] = await db
      .select()
      .from(workspaceInvites)
      .where(and(eq(workspaceInvites.tokenHash, sha256(token)), eq(workspaceInvites.status, "pending")))
      .limit(1);
    if (!invite) throw new ApiError(400, "Invitation is invalid or has expired", "invite_invalid");
    if (invite.expiresAt <= new Date()) {
      await db.update(workspaceInvites).set({ status: "expired" }).where(eq(workspaceInvites.id, invite.id));
      throw new ApiError(400, "Invitation has expired", "invite_expired");
    }
    if (invite.email.toLowerCase() !== user.email.toLowerCase()) {
      throw new ApiError(403, "This invitation was sent to a different email address", "invite_email_mismatch");
    }
    await db.transaction(async (tx) => {
      await tx
        .insert(workspaceMembers)
        .values({ workspaceId: invite.workspaceId, userId: user.id, role: invite.role, invitedBy: invite.invitedBy })
        .onConflictDoNothing();
      await tx
        .update(workspaceInvites)
        .set({ status: "accepted", acceptedAt: new Date() })
        .where(eq(workspaceInvites.id, invite.id));
    });
    await audit({
      workspaceId: invite.workspaceId,
      actorId: user.id,
      actorType: "user",
      actorLabel: user.email,
      action: "invite.accepted",
      entityType: "workspace_invite",
      entityId: invite.id,
      after: { email: invite.email, role: invite.role },
    });
    return apiOk({ ok: true, workspaceId: invite.workspaceId });
  } catch (error) {
    return apiError(error);
  }
}
