import bcrypt from "bcryptjs";
import { eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { ApiError, apiError, apiOk, assertSameOrigin, parseJson, requireApiContext } from "@/lib/api";
import { getSessionContext } from "@/lib/session";
import { audit } from "@/lib/audit";
import { passwordSchema, profileSchema } from "@/lib/validation";
import { getRequestIp, getUserAgent } from "@/lib/http";

export const runtime = "nodejs";

export async function PATCH(req: Request) {
  try {
    assertSameOrigin(req);
    await requireApiContext(req, "workspace:read");
    const session = await getSessionContext();
    if (!session) throw new ApiError(401, "Authentication required", "unauthenticated");
    const input = await parseJson(req, profileSchema);
    const db = getDb();
    const [existing] = await db.select().from(users).where(eq(users.id, session.user.id)).limit(1);
    if (!existing) throw new ApiError(404, "User not found", "user_not_found");
    const [updated] = await db
      .update(users)
      .set({
        name: input.name,
        timezone: input.timezone,
        preferences: input.preferences,
        updatedAt: new Date(),
      })
      .where(eq(users.id, session.user.id))
      .returning();
    await audit({
      workspaceId: session.workspace.id,
      actorId: session.user.id,
      actorType: "user",
      actorLabel: session.user.email,
      action: "profile.updated",
      entityType: "user",
      entityId: session.user.id,
      before: { name: existing.name, timezone: existing.timezone },
      after: { name: updated.name, timezone: updated.timezone },
      ip: getRequestIp(req),
      userAgent: getUserAgent(req),
    });
    return apiOk({
      user: {
        id: updated.id,
        name: updated.name,
        email: updated.email,
        timezone: updated.timezone,
        preferences: updated.preferences,
      },
    });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    await requireApiContext(req, "workspace:read");
    const session = await getSessionContext();
    if (!session) throw new ApiError(401, "Authentication required", "unauthenticated");
    const input = await parseJson(req, passwordSchema);
    const db = getDb();
    const [user] = await db.select().from(users).where(eq(users.id, session.user.id)).limit(1);
    if (!user) throw new ApiError(404, "User not found", "user_not_found");
    const valid = await bcrypt.compare(input.currentPassword, user.passwordHash);
    if (!valid) throw new ApiError(400, "Current password is incorrect", "invalid_password");
    if (input.currentPassword === input.newPassword) {
      throw new ApiError(400, "Choose a different password", "password_reused");
    }
    const hash = await bcrypt.hash(input.newPassword, 12);
    await db
      .update(users)
      .set({ passwordHash: hash, updatedAt: new Date(), failedLoginAttempts: 0, lockedUntil: null })
      .where(eq(users.id, user.id));
    await audit({
      workspaceId: session.workspace.id,
      actorId: user.id,
      actorType: "user",
      actorLabel: user.email,
      action: "password.changed",
      entityType: "user",
      entityId: user.id,
      ip: getRequestIp(req),
      userAgent: getUserAgent(req),
    });
    return apiOk({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
