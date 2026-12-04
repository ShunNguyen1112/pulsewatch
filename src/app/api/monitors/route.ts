import { and, eq, inArray, isNull } from "drizzle-orm";
import { getDb, getPool } from "@/db";
import { monitorGroups, monitorTags, monitors } from "@/db/schema";
import { apiError, apiOk, parseJson, requireApiContext } from "@/lib/api";
import { auditFromApi } from "@/lib/audit";
import { monitorInputSchema } from "@/lib/validation";
import { ensureHeartbeatToken, monitorDto, monitorWriteValues, replaceTags } from "@/lib/monitor-service";
import { getDailyBars } from "@/lib/stats";
import { encodeHistory } from "@/lib/history";

export const runtime = "nodejs";

function percent(available: number, monitored: number): number | null {
  return monitored > 0 ? (available / monitored) * 100 : null;
}

export async function GET(req: Request) {
  try {
    const ctx = await requireApiContext(req, "monitors:read");
    const db = getDb();
    const [rows, groups, tags] = await Promise.all([
      db
        .select({ monitor: monitors, groupName: monitorGroups.name })
        .from(monitors)
        .leftJoin(monitorGroups, eq(monitors.groupId, monitorGroups.id))
        .where(and(eq(monitors.workspaceId, ctx.workspace.id), isNull(monitors.deletedAt)))
        .orderBy(monitors.name),
      db.select().from(monitorGroups).where(eq(monitorGroups.workspaceId, ctx.workspace.id)).orderBy(monitorGroups.sortOrder),
      db
        .select()
        .from(monitorTags)
        .innerJoin(monitors, eq(monitorTags.monitorId, monitors.id))
        .where(and(eq(monitors.workspaceId, ctx.workspace.id), isNull(monitors.deletedAt))),
    ]);

    const tagsByMonitor = new Map<string, string[]>();
    for (const row of tags) {
      const list = tagsByMonitor.get(row.monitor_tags.monitorId) ?? [];
      list.push(row.monitor_tags.tag);
      tagsByMonitor.set(row.monitor_tags.monitorId, list);
    }
    const ids = rows.map((r) => r.monitor.id);
    const daily = ids.length
      ? await getPool().query<{
          monitor_id: string;
          monitored_seconds: number;
          downtime_seconds: number;
          total_checks: number;
          avg_sum: number;
        }>(
          `SELECT monitor_id,
                  SUM(monitored_seconds)::int AS monitored_seconds,
                  SUM(downtime_seconds)::int AS downtime_seconds,
                  SUM(total_checks)::int AS total_checks,
                  SUM(COALESCE(avg_response_ms,0) * total_checks)::bigint AS avg_sum
           FROM uptime_daily
           WHERE monitor_id = ANY($1::uuid[]) AND bucket_date >= NOW() - INTERVAL '30 days'
           GROUP BY monitor_id`,
          [ids],
        )
      : { rows: [] as Array<{ monitor_id: string; monitored_seconds: number; downtime_seconds: number; total_checks: number; avg_sum: number }> };
    const dailyMap = new Map(daily.rows.map((r) => [r.monitor_id, r]));
    const bars = await getDailyBars(ids, 90);
    const includeSecrets = ctx.role !== "viewer";

    return apiOk({
      monitors: rows.map(({ monitor, groupName }) => {
        const d = dailyMap.get(monitor.id);
        return {
          ...monitorDto(
            monitor,
            tagsByMonitor.get(monitor.id) ?? [],
            groupName,
            { includeSecrets },
          ),
          uptimePercent: d ? percent(d.monitored_seconds - d.downtime_seconds, d.monitored_seconds) : null,
          averageResponseMs: d && d.total_checks > 0 ? Math.round(Number(d.avg_sum) / d.total_checks) : null,
          downtimeSeconds: d?.downtime_seconds ?? 0,
          history: encodeHistory(bars.get(monitor.id) ?? []),
        };
      }),
      groups,
      total: rows.length,
    });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(req: Request) {
  try {
    const ctx = await requireApiContext(req, "monitors:create");
    const input = await parseJson(req, monitorInputSchema);
    const db = getDb();

    if (input.groupId) {
      const [group] = await db
        .select({ id: monitorGroups.id })
        .from(monitorGroups)
        .where(and(eq(monitorGroups.id, input.groupId), eq(monitorGroups.workspaceId, ctx.workspace.id)))
        .limit(1);
      if (!group) return Response.json({ error: "Monitor group not found" }, { status: 400 });
    }
    if (input.allowPrivateTargets && ctx.role === "operator") {
      return Response.json(
        { error: "Only an admin can enable private-network monitoring targets" },
        { status: 403 },
      );
    }

    const values = monitorWriteValues(input, ctx.workspace.id, ctx.actorId!);
    const heartbeatToken = ensureHeartbeatToken(input);
    const [monitor] = await db
      .insert(monitors)
      .values({
        ...values,
        heartbeatToken,
        nextCheckAt: new Date(),
        currentStatus: "unknown",
      })
      .returning();
    await replaceTags(monitor.id, input.tags);
    await auditFromApi(ctx, req, {
      action: "monitor.created",
      entityType: "monitor",
      entityId: monitor.id,
      after: {
        name: monitor.name,
        type: monitor.type,
        target: monitor.target,
        intervalSeconds: monitor.intervalSeconds,
      },
    });

    return apiOk({ monitor: monitorDto(monitor, input.tags, null, { includeSecrets: true }) }, { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}
