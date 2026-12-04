import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { users, workspaceInvites, workspaceMembers } from "@/db/schema";
import { ApiError, apiError, apiOk, assertSameOrigin, parseJson, requireApiContext } from "@/lib/api";
import { auditFromApi } from "@/lib/audit";
import { inviteInputSchema } from "@/lib/validation";
import { randomToken, sha256 } from "@/lib/crypto";
import { getEnv } from "@/lib/env";
import { sendEmail } from "@/lib/email";

export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    const ctx = await requireApiContext(req, "members:read");
    const rows = await getDb()
      .select({
        id: workspaceInvites.id,
        email: workspaceInvites.email,
        role: workspaceInvites.role,
        status: workspaceInvites.status,
        expiresAt: workspaceInvites.expiresAt,
        createdAt: workspaceInvites.createdAt,
        inviterName: users.name,
      })
      .from(workspaceInvites)
      .leftJoin(users, eq(workspaceInvites.invitedBy, users.id))
      .where(eq(workspaceInvites.workspaceId, ctx.workspace.id));
    return apiOk({ invites: rows });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const ctx = await requireApiContext(req, "members:invite");
    if (ctx.isApiKey) throw new ApiError(403, "API keys cannot invite members", "forbidden");
    const input = await parseJson(req, inviteInputSchema);
    const email = input.email.trim().toLowerCase();
    const db = getDb();
    const [existingMember] = await db
      .select({ userId: users.id })
      .from(users)
      .innerJoin(workspaceMembers, eq(workspaceMembers.userId, users.id))
      .where(and(eq(workspaceMembers.workspaceId, ctx.workspace.id), sql`lower(${users.email}) = ${email}`))
      .limit(1);
    if (existingMember) throw new ApiError(409, "That user is already a member", "already_member");

    const [existingInvite] = await db
      .select({ id: workspaceInvites.id })
      .from(workspaceInvites)
      .where(
        and(
          eq(workspaceInvites.workspaceId, ctx.workspace.id),
          sql`lower(${workspaceInvites.email}) = ${email}`,
          eq(workspaceInvites.status, "pending"),
        ),
      )
      .limit(1);
    if (existingInvite) throw new ApiError(409, "An invitation is already pending for that email", "invite_exists");

    const rawToken = randomToken(32);
    const tokenHash = sha256(rawToken);
    const expiresAt = new Date(Date.now() + 7 * 86_400_000);
    const [invite] = await db
      .insert(workspaceInvites)
      .values({
        workspaceId: ctx.workspace.id,
        email,
        role: input.role,
        tokenHash,
        expiresAt,
        invitedBy: ctx.actorId,
      })
      .returning();
    const link = `${getEnv().APP_URL}/invite/${rawToken}`;
    const emailResult = await sendEmail({
      to: email,
      subject: `You are invited to ${ctx.workspace.name} on PulseWatch`,
      text: `${ctx.actorLabel} invited you to join ${ctx.workspace.name} as ${input.role}.\n\nAccept the invitation: ${link}\n\nThis link expires in 7 days.`,
      html: `<p>${ctx.actorLabel} invited you to join <strong>${ctx.workspace.name}</strong> as <strong>${input.role}</strong>.</p><p><a href="${link}">Accept the invitation</a></p><p>This link expires in 7 days.</p>`,
    });
    await auditFromApi(ctx, req, {
      action: "invite.created",
      entityType: "workspace_invite",
      entityId: invite.id,
      after: { email, role: input.role, expiresAt },
      metadata: { emailSent: emailResult.ok },
    });
    return apiOk({ invite, link, emailSent: emailResult.ok, emailError: emailResult.error ?? null }, { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}
