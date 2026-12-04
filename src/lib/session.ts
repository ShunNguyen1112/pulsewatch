import "server-only";
import { auth } from "@/auth";
import { getDb } from "@/db";
import { workspaceMembers, workspaces, users } from "@/db/schema";
import { and, asc, eq } from "drizzle-orm";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { MemberRole, User, Workspace } from "@/db/schema";
import { can, type Permission } from "@/lib/permissions";

export const WORKSPACE_COOKIE = "pw_workspace";

export type AuthUser = Pick<User, "id" | "name" | "email" | "image" | "timezone" | "preferences" | "status">;
export type WorkspaceWithRole = Workspace & { role: MemberRole };

export type SessionContext = {
  user: AuthUser;
  workspaces: WorkspaceWithRole[];
  workspace: WorkspaceWithRole;
  role: MemberRole;
};

export async function getSessionUser(): Promise<AuthUser | null> {
  const session = await auth();
  const id = session?.user?.id;
  if (!id) return null;
  const db = getDb();
  const [user] = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      image: users.image,
      timezone: users.timezone,
      preferences: users.preferences,
      status: users.status,
    })
    .from(users)
    .where(eq(users.id, id))
    .limit(1);
  if (!user || user.status !== "active") return null;
  return user;
}

export async function getUserWorkspaces(userId: string): Promise<WorkspaceWithRole[]> {
  const db = getDb();
  const rows = await db
    .select({ workspace: workspaces, role: workspaceMembers.role })
    .from(workspaceMembers)
    .innerJoin(workspaces, eq(workspaceMembers.workspaceId, workspaces.id))
    .where(eq(workspaceMembers.userId, userId))
    .orderBy(asc(workspaces.createdAt));
  return rows.map((r) => ({ ...r.workspace, role: r.role }));
}

export async function getSessionContext(): Promise<SessionContext | null> {
  const user = await getSessionUser();
  if (!user) return null;
  const memberships = await getUserWorkspaces(user.id);
  if (memberships.length === 0) return null;
  const cookieStore = await cookies();
  const requested = cookieStore.get(WORKSPACE_COOKIE)?.value;
  const workspace = memberships.find((w) => w.id === requested) ?? memberships[0];
  return { user, workspaces: memberships, workspace, role: workspace.role };
}

/** Page guard. Redirects instead of throwing an API-style error. */
export async function requireSession(): Promise<SessionContext> {
  const ctx = await getSessionContext();
  if (!ctx) redirect("/login");
  return ctx;
}

export async function requirePermission(permission: Permission): Promise<SessionContext> {
  const ctx = await requireSession();
  if (!can(ctx.role, permission)) redirect("/dashboard?forbidden=1");
  return ctx;
}

export async function requireWorkspaceMembership(
  userId: string,
  workspaceId: string,
): Promise<{ workspace: Workspace; role: MemberRole } | null> {
  const db = getDb();
  const [row] = await db
    .select({ workspace: workspaces, role: workspaceMembers.role })
    .from(workspaceMembers)
    .innerJoin(workspaces, eq(workspaceMembers.workspaceId, workspaces.id))
    .where(and(eq(workspaceMembers.userId, userId), eq(workspaceMembers.workspaceId, workspaceId)))
    .limit(1);
  if (!row) return null;
  return { workspace: row.workspace, role: row.role };
}
