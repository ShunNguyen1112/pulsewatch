import { and, count, desc, eq, isNull } from "drizzle-orm";
import { getDb } from "@/db";
import { inAppNotifications } from "@/db/schema";
import { apiError, apiOk, assertSameOrigin, requireApiContext } from "@/lib/api";

export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    const ctx = await requireApiContext(req, "workspace:read");
    const db = getDb();
    const [items, unread] = await Promise.all([
      db
        .select()
        .from(inAppNotifications)
        .where(eq(inAppNotifications.workspaceId, ctx.workspace.id))
        .orderBy(desc(inAppNotifications.createdAt))
        .limit(20),
      db
        .select({ value: count() })
        .from(inAppNotifications)
        .where(and(eq(inAppNotifications.workspaceId, ctx.workspace.id), isNull(inAppNotifications.readAt))),
    ]);
    return apiOk({ notifications: items, unreadCount: Number(unread[0]?.value ?? 0) });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const ctx = await requireApiContext(req, "workspace:read");
    const body = (await req.json().catch(() => ({}))) as { id?: string; all?: boolean };
    const db = getDb();
    if (body.all) {
      await db
        .update(inAppNotifications)
        .set({ readAt: new Date() })
        .where(and(eq(inAppNotifications.workspaceId, ctx.workspace.id), isNull(inAppNotifications.readAt)));
    } else if (body.id) {
      await db
        .update(inAppNotifications)
        .set({ readAt: new Date() })
        .where(and(eq(inAppNotifications.id, body.id), eq(inAppNotifications.workspaceId, ctx.workspace.id)));
    }
    return apiOk({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
