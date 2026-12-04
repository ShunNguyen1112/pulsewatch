import { and, count, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { users, workspaceMembers } from "@/db/schema";
import { ApiError, apiError, apiOk, assertSameOrigin, parseJson, requireApiContext } from "@/lib/api";
import { auditFromApi } from "@/lib/audit";

export const runtime = "nodejs";
type Params = { params: Promise<{ id: string }> };

const schema = z.object({ role: z.enum(["owner", "admin", "operator", "viewer"]) });

async function memberCount(workspaceId: string, role: "owner") {
  const [row] = await getDb()
    .select({ value: count() })
    .from(workspaceMembers)
    .where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.role, role)));
  return Number(row?.value ?? 0);
}

export async function PATCH(req: Request, { params }: Params) {
  try {
    assertSameOrigin(req);
    const ctx = await requireApiContext(req, "members:update");
    const { id: userId } = await params;
    const input = await parseJson(req, schema);
    if (ctx.isApiKey) throw new ApiError(403, "API keys cannot manage members", "forbidden");
    const db = getDb();
    const [membership] = await db
      .select({ member: workspaceMembers, user: users })
      .from(workspaceMembers)
      .innerJoin(users, eq(workspaceMembers.userId, users.id))
      .where(and(eq(workspaceMembers.workspaceId, ctx.workspace.id), eq(workspaceMembers.userId, userId)))
      .limit(1);
    if (!membership) throw new ApiError(404, "Member not found", "member_not_found");
    if (ctx.role === "admin" && membership.member.role === "owner") {
      throw new ApiError(403, "Only an owner can change another owner's role", "forbidden");
    }
    if (ctx.role !== "owner" && input.role === "owner") {
      throw new ApiError(403, "Only an owner can grant ownership", "forbidden");
    }
    if (membership.member.role === "owner" && input.role !== "owner") {
      const owners = await memberCount(ctx.workspace.id, "owner");
      if (owners <= 1) throw new ApiError(409, "The workspace must have at least one owner", "last_owner");
    }
    const [updated] = await db
      .update(workspaceMembers)
      .set({ role: input.role, updatedAt: new Date() })
      .where(eq(workspaceMembers.id, membership.member.id))
      .returning();
    await auditFromApi(ctx, req, {
      action: "member.role_changed",
      entityType: "workspace_member",
      entityId: updated.id,
      before: { userId, role: membership.member.role },
      after: { userId, role: updated.role },
    });
    return apiOk({ member: updated });
  } catch (error) {
    return apiError(error);
  }
}

export async function DELETE(req: Request, { params }: Params) {
  try {
    assertSameOrigin(req);
    const ctx = await requireApiContext(req, "members:remove");
    const { id: userId } = await params;
    if (ctx.isApiKey) throw new ApiError(403, "API keys cannot manage members", "forbidden");
    const db = getDb();
    const [membership] = await db
      .select()
      .from(workspaceMembers)
      .where(and(eq(workspaceMembers.workspaceId, ctx.workspace.id), eq(workspaceMembers.userId, userId)))
      .limit(1);
    if (!membership) throw new ApiError(404, "Member not found", "member_not_found");
    if (membership.role === "owner" && (await memberCount(ctx.workspace.id, "owner")) <= 1) {
      throw new ApiError(409, "The last owner cannot be removed", "last_owner");
    }
    if (ctx.role === "admin" && membership.role === "owner") {
      throw new ApiError(403, "Admins cannot remove an owner", "forbidden");
    }
    await db.delete(workspaceMembers).where(eq(workspaceMembers.id, membership.id));
    await auditFromApi(ctx, req, {
      action: "member.removed",
      entityType: "workspace_member",
      entityId: membership.id,
      before: { userId, role: membership.role },
    });
    return apiOk({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
