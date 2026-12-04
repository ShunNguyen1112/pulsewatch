import { getSessionContext } from "@/lib/session";
import { apiError, apiOk, requireApiContext } from "@/lib/api";
import { createWorkspaceForUser } from "@/lib/workspaces";
import { auditFromApi } from "@/lib/audit";
import { z } from "zod";
import { rateLimit } from "@/lib/rate-limit";
import { getRequestIp } from "@/lib/http";

export const runtime = "nodejs";

const schema = z.object({
  name: z.string().trim().min(1).max(120),
  timezone: z.string().max(64).default("UTC"),
});

export async function GET() {
  try {
    const ctx = await getSessionContext();
    if (!ctx) return Response.json({ error: "Authentication required" }, { status: 401 });
    return apiOk({ workspaces: ctx.workspaces });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(req: Request) {
  try {
    const ctx = await requireApiContext(req, "workspace:read");
    if (ctx.isApiKey) return Response.json({ error: "API keys cannot create workspaces" }, { status: 403 });
    const ip = getRequestIp(req);
    const limit = await rateLimit(`workspace-create:${ip}`, 5, 3600);
    if (!limit.allowed) return Response.json({ error: "Too many workspaces created" }, { status: 429 });
    const input = schema.parse(await req.json());
    const workspace = await createWorkspaceForUser({ userId: ctx.actorId!, ...input });
    await auditFromApi(ctx, req, {
      action: "workspace.created",
      entityType: "workspace",
      entityId: workspace.id,
      after: { name: workspace.name, slug: workspace.slug },
    });
    return apiOk({ workspace }, { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}
