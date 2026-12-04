import { and, eq, isNull } from "drizzle-orm";
import { getDb } from "@/db";
import { monitors } from "@/db/schema";
import { apiError } from "@/lib/api";
import { enqueueMonitorCheck } from "@/lib/monitor/scheduler";
import { rateLimit } from "@/lib/rate-limit";
import { getRequestIp } from "@/lib/http";

export const runtime = "nodejs";
type Params = { params: Promise<{ token: string }> };

async function handle(req: Request, { params }: Params) {
  try {
    const { token } = await params;
    if (!token || token.length > 200) return Response.json({ error: "Invalid heartbeat token" }, { status: 404 });
    const ip = getRequestIp(req);
    const limit = await rateLimit(`heartbeat:${token.slice(0, 12)}:${ip}`, 120, 60);
    if (!limit.allowed) {
      return Response.json(
        { error: "Too many heartbeats" },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } },
      );
    }
    const db = getDb();
    const [monitor] = await db
      .select({
        id: monitors.id,
        workspaceId: monitors.workspaceId,
        name: monitors.name,
        type: monitors.type,
        isPaused: monitors.isPaused,
        heartbeatIntervalSeconds: monitors.heartbeatIntervalSeconds,
        heartbeatGraceSeconds: monitors.heartbeatGraceSeconds,
      })
      .from(monitors)
      .where(and(eq(monitors.heartbeatToken, token), isNull(monitors.deletedAt)))
      .limit(1);
    if (!monitor || monitor.type !== "heartbeat") {
      return Response.json({ error: "Heartbeat not found" }, { status: 404 });
    }
    const now = new Date();
    if (monitor.isPaused) {
      return Response.json({ ok: true, paused: true, receivedAt: now.toISOString() }, { status: 202 });
    }
    await db
      .update(monitors)
      .set({
        lastHeartbeatAt: now,
        nextCheckAt: new Date(now.getTime() + (monitor.heartbeatIntervalSeconds + monitor.heartbeatGraceSeconds) * 1000),
        updatedAt: now,
      })
      .where(eq(monitors.id, monitor.id));
    await enqueueMonitorCheck({ monitorId: monitor.id, workspaceId: monitor.workspaceId, kind: "heartbeat" });
    return Response.json({ ok: true, receivedAt: now.toISOString() }, { status: 202 });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(req: Request, ctx: Params) {
  return handle(req, ctx);
}

export async function GET(req: Request, ctx: Params) {
  return handle(req, ctx);
}
