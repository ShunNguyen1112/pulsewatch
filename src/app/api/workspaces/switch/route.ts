import { cookies } from "next/headers";
import { apiError, apiOk, requireApiContext } from "@/lib/api";
import { getSessionContext, WORKSPACE_COOKIE } from "@/lib/session";

export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    await requireApiContext(req, "workspace:read");
    const body = (await req.json().catch(() => ({}))) as { workspaceId?: string };
    if (!body.workspaceId) return Response.json({ error: "workspaceId is required" }, { status: 400 });
    const session = await getSessionContext();
    if (!session?.workspaces.some((w) => w.id === body.workspaceId)) {
      return Response.json({ error: "Workspace not found" }, { status: 404 });
    }
    const store = await cookies();
    store.set(WORKSPACE_COOKIE, body.workspaceId, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 60 * 60 * 24 * 365,
    });
    return apiOk({ ok: true, workspaceId: body.workspaceId });
  } catch (error) {
    return apiError(error);
  }
}
