import { and, count, desc, eq, gte, ilike, lte, or, type SQL } from "drizzle-orm";
import { getDb } from "@/db";
import { auditLogs, users } from "@/db/schema";
import { apiError, apiOk, requireApiContext } from "@/lib/api";

export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    const ctx = await requireApiContext(req, "audit:read");
    const url = new URL(req.url);
    const page = Math.max(1, Number(url.searchParams.get("page") ?? 1));
    const pageSize = Math.min(200, Math.max(1, Number(url.searchParams.get("pageSize") ?? 30)));
    const action = url.searchParams.get("action");
    const entityType = url.searchParams.get("entityType");
    const actor = url.searchParams.get("actor");
    const from = url.searchParams.get("from");
    const to = url.searchParams.get("to");
    const search = url.searchParams.get("q");

    const conditions: SQL[] = [eq(auditLogs.workspaceId, ctx.workspace.id)];
    if (action) conditions.push(eq(auditLogs.action, action));
    if (entityType) conditions.push(eq(auditLogs.entityType, entityType));
    if (from) conditions.push(gte(auditLogs.createdAt, new Date(from)));
    if (to) conditions.push(lte(auditLogs.createdAt, new Date(to)));
    if (actor) {
      conditions.push(or(ilike(auditLogs.actorLabel, `%${actor}%`), ilike(users.name, `%${actor}%`))!);
    }
    if (search) {
      const like = `%${search.slice(0, 100)}%`;
      conditions.push(or(ilike(auditLogs.action, like), ilike(auditLogs.entityType, like), ilike(auditLogs.entityId, like))!);
    }

    const db = getDb();
    const [rows, total] = await Promise.all([
      db
        .select({
          id: auditLogs.id,
          action: auditLogs.action,
          entityType: auditLogs.entityType,
          entityId: auditLogs.entityId,
          actorType: auditLogs.actorType,
          actorLabel: auditLogs.actorLabel,
          actorName: users.name,
          before: auditLogs.before,
          after: auditLogs.after,
          metadata: auditLogs.metadata,
          ip: auditLogs.ip,
          createdAt: auditLogs.createdAt,
        })
        .from(auditLogs)
        .leftJoin(users, eq(auditLogs.actorId, users.id))
        .where(and(...conditions))
        .orderBy(desc(auditLogs.createdAt))
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      db.select({ value: count() }).from(auditLogs).leftJoin(users, eq(auditLogs.actorId, users.id)).where(and(...conditions)),
    ]);
    return apiOk({
      logs: rows,
      pagination: {
        page,
        pageSize,
        total: Number(total[0]?.value ?? 0),
        totalPages: Math.max(1, Math.ceil(Number(total[0]?.value ?? 0) / pageSize)),
      },
    });
  } catch (error) {
    return apiError(error);
  }
}
