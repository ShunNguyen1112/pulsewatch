import { and, eq, isNull } from "drizzle-orm";
import { getDb } from "@/db";
import { monitorGroups, monitors } from "@/db/schema";
import { apiError, apiOk, parseJson, requireApiContext } from "@/lib/api";
import { monitorInputSchema } from "@/lib/validation";
import { ensureHeartbeatToken, monitorWriteValues, replaceTags } from "@/lib/monitor-service";

export const runtime = "nodejs";

function publicMonitor(monitor: typeof monitors.$inferSelect) {
  return {
    id: monitor.id,
    name: monitor.name,
    type: monitor.type,
    target: monitor.target,
    intervalSeconds: monitor.intervalSeconds,
    status: monitor.currentStatus,
    lastCheckedAt: monitor.lastCheckedAt,
    lastResponseTimeMs: monitor.lastResponseTimeMs,
    sslExpiresAt: monitor.sslExpiresAt,
    domainExpiresAt: monitor.domainExpiresAt,
    createdAt: monitor.createdAt,
    updatedAt: monitor.updatedAt,
  };
}

export async function GET(req: Request) {
  try {
    const ctx = await requireApiContext(req, "monitors:read");
    const rows = await getDb()
      .select()
      .from(monitors)
      .where(and(eq(monitors.workspaceId, ctx.workspace.id), isNull(monitors.deletedAt)));
    return apiOk({
      data: rows.map(publicMonitor),
      meta: { total: rows.length, workspaceId: ctx.workspace.id },
    });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(req: Request) {
  try {
    const ctx = await requireApiContext(req, "monitors:create");
    const input = await parseJson(req, monitorInputSchema);
    if (input.groupId) {
      const [group] = await getDb()
        .select({ id: monitorGroups.id })
        .from(monitorGroups)
        .where(and(eq(monitorGroups.id, input.groupId), eq(monitorGroups.workspaceId, ctx.workspace.id)))
        .limit(1);
      if (!group) return Response.json({ error: "Monitor group not found in this workspace" }, { status: 400 });
    }
    const [created] = await getDb()
      .insert(monitors)
      .values({
        ...monitorWriteValues(input, ctx.workspace.id, ctx.actorId),
        heartbeatToken: ensureHeartbeatToken(input),
        nextCheckAt: new Date(),
      })
      .returning();
    await replaceTags(created.id, input.tags);
    return apiOk({ data: publicMonitor(created) }, { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}
