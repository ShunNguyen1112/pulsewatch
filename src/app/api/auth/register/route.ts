import bcrypt from "bcryptjs";
import { and, eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import {
  alertChannels,
  alertRuleChannels,
  alertRules,
  users,
  workspaceInvites,
  workspaceMembers,
  workspaces,
} from "@/db/schema";
import { apiError, apiOk, assertSameOrigin, parseJson } from "@/lib/api";
import { encryptJson, sha256 } from "@/lib/crypto";
import { getRequestIp, getUserAgent } from "@/lib/http";
import { rateLimit } from "@/lib/rate-limit";
import { audit } from "@/lib/audit";
import { registerSchema } from "@/lib/validation";
import { slugify } from "@/lib/utils";

export const runtime = "nodejs";

async function uniqueSlug(base: string): Promise<string> {
  const db = getDb();
  const root = slugify(base) || "workspace";
  for (let i = 0; i < 10; i++) {
    const candidate = i === 0 ? root : `${root}-${i + 1}`;
    const [existing] = await db.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.slug, candidate)).limit(1);
    if (!existing) return candidate;
  }
  return `${root}-${Date.now().toString(36)}`;
}

export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const ip = getRequestIp(req);
    const limit = await rateLimit(`register:${ip}`, 8, 3600);
    if (!limit.allowed) {
      return Response.json(
        { error: "Too many sign-up attempts. Try again later.", code: "rate_limited" },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } },
      );
    }
    const input = await parseJson(req, registerSchema);
    const email = input.email.trim().toLowerCase();
    const db = getDb();

    const [existing] = await db
      .select({ id: users.id })
      .from(users)
      .where(sql`lower(${users.email}) = ${email}`)
      .limit(1);
    if (existing) {
      return Response.json(
        { error: "An account with this email already exists", code: "email_exists" },
        { status: 409 },
      );
    }

    let invite: typeof workspaceInvites.$inferSelect | null = null;
    if (input.inviteToken) {
      const [found] = await db
        .select()
        .from(workspaceInvites)
        .where(and(eq(workspaceInvites.tokenHash, sha256(input.inviteToken)), eq(workspaceInvites.status, "pending")))
        .limit(1);
      if (!found || found.expiresAt <= new Date() || found.email.toLowerCase() !== email) {
        return Response.json({ error: "Invitation is invalid or has expired", code: "invite_invalid" }, { status: 400 });
      }
      invite = found;
    }

    const passwordHash = await bcrypt.hash(input.password, 12);

    const result = await db.transaction(async (tx) => {
      const [user] = await tx
        .insert(users)
        .values({
          name: input.name.trim(),
          email,
          passwordHash,
          timezone: "UTC",
          lastLoginAt: new Date(),
        })
        .returning();

      let workspaceId: string;
      if (invite) {
        workspaceId = invite.workspaceId;
        await tx.insert(workspaceMembers).values({
          workspaceId,
          userId: user.id,
          role: invite.role,
          invitedBy: invite.invitedBy,
        });
        await tx
          .update(workspaceInvites)
          .set({ status: "accepted", acceptedAt: new Date() })
          .where(eq(workspaceInvites.id, invite.id));
      } else {
        const slug = await uniqueSlug(input.workspaceName || `${input.name}'s workspace`);
        const [workspace] = await tx
          .insert(workspaces)
          .values({
            name: input.workspaceName || `${input.name}'s workspace`,
            slug,
            timezone: "UTC",
            createdBy: user.id,
          })
          .returning();
        workspaceId = workspace.id;
        await tx.insert(workspaceMembers).values({ workspaceId, userId: user.id, role: "owner" });

        // A working default alert route: in-app notifications for down/recovery.
        const [channel] = await tx
          .insert(alertChannels)
          .values({
            workspaceId,
            name: "In-app notifications",
            type: "inapp",
            config: encryptJson({}),
            isActive: true,
          })
          .returning();
        const [rule] = await tx
          .insert(alertRules)
          .values({
            workspaceId,
            name: "All monitor incidents",
            events: ["monitor_down", "monitor_recovered"],
            isActive: true,
          })
          .returning();
        await tx.insert(alertRuleChannels).values({ ruleId: rule.id, channelId: channel.id });
      }

      return { userId: user.id, workspaceId };
    });

    await audit({
      workspaceId: result.workspaceId,
      actorId: result.userId,
      actorType: "user",
      actorLabel: email,
      action: "user.registered",
      entityType: "user",
      entityId: result.userId,
      ip,
      userAgent: getUserAgent(req),
      metadata: { invited: Boolean(invite) },
    });

    return apiOk({ ok: true, userId: result.userId, workspaceId: result.workspaceId }, { status: 201 });
  } catch (error) {
    if (error instanceof Error && error.message === "rate") {
      return Response.json({ error: "Too many sign-up attempts. Try again later.", code: "rate_limited" }, { status: 429 });
    }
    return apiError(error);
  }
}
