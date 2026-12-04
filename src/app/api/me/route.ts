import { getSessionContext } from "@/lib/session";
import { apiError, apiOk } from "@/lib/api";

export const runtime = "nodejs";

export async function GET() {
  try {
    const ctx = await getSessionContext();
    if (!ctx) return Response.json({ error: "Authentication required", code: "unauthenticated" }, { status: 401 });
    return apiOk({
      user: ctx.user,
      workspace: ctx.workspace,
      workspaces: ctx.workspaces,
      role: ctx.role,
    });
  } catch (error) {
    return apiError(error);
  }
}
