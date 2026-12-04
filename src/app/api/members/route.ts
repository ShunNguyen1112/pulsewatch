import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { users, workspaceMembers } from "@/db/schema";
import { apiError, apiOk, requireApiContext } from "@/lib/api";

export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    const ctx = await requireApiContext(req, "members:read");
    const rows = await getDb()
      .select({
        id: workspaceMembers.id,
        userId: users.id,
        name: users.name,
        email: users.email,
        role: workspaceMembers.role,
        lastLoginAt: users.lastLoginAt,
        joinedAt: workspaceMembers.createdAt,
      })
      .from(workspaceMembers)
      .innerJoin(users, eq(workspaceMembers.userId, users.id))
      .where(eq(workspaceMembers.workspaceId, ctx.workspace.id));
    return apiOk({ members: rows });
  } catch (error) {
    return apiError(error);
  }
}
