import { and, eq, isNull } from "drizzle-orm";
import { getDb } from "@/db";
import { monitorGroups, monitorStatusHistory, monitors } from "@/db/schema";
import { ApiError, apiError, apiOk, parseJson, requireApiContext } from "@/lib/api";
import { auditFromApi } from "@/lib/audit";
import { monitorInputSchema } from "@/lib/validation";
import { ensureHeartbeatToken, monitorDto, monitorWriteValues, replaceTags } from "@/lib/monitor-service";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Params) {
  try {
    const ctx = await requireApiContext(req, "monitors:read");
    const { id } = await params;
    const db = getDb();
    const [row] = await db
      .select({ monitor: monitors, groupName: monitorGroups.name })
      .from(monitors)
      .leftJoin(monitorGroups, eq(monitors.groupId, monitorGroups.id))
      .where(and(eq(monitors.id, id), eq(monitors.workspaceId, ctx.workspace.id), isNull(monitors.deletedAt)))
      .limit(1);
    if (!row) throw new ApiError(404, "Monitor not found", "monitor_not_found");
    return apiOk({
      monitor: monitorDto(row.monitor, [], row.groupName, { includeSecrets: ctx.role !== "viewer" }),
    });
  } catch (error) {
    return apiError(error);
  }
}

export async function PATCH(req: Request, { params }: Params) {
  try {
    const ctx = await requireApiContext(req, "monitors:update");
    const { id } = await params;
    const input = await parseJson(req, monitorInputSchema);
    const db = getDb();
    const [existing] = await db
      .select()
      .from(monitors)
      .where(and(eq(monitors.id, id), eq(monitors.workspaceId, ctx.workspace.id), isNull(monitors.deletedAt)))
      .limit(1);
    if (!existing) throw new ApiError(404, "Monitor not found", "monitor_not_found");

    if (input.groupId) {
      const [group] = await db
        .select({ id: monitorGroups.id })
        .from(monitorGroups)
        .where(and(eq(monitorGroups.id, input.groupId), eq(monitorGroups.workspaceId, ctx.workspace.id)))
        .limit(1);
      if (!group) return Response.json({ error: "Monitor group not found" }, { status: 400 });
    }
    if (input.allowPrivateTargets && ctx.role === "operator" && !existing.allowPrivateTargets) {
      return Response.json(
        { error: "Only an admin can enable private-network monitoring targets" },
        { status: 403 },
      );
    }

    const values = monitorWriteValues(input, ctx.workspace.id, existing.createdBy ?? ctx.actorId!);
    delete (values as Partial<typeof values>).createdBy;
    const heartbeatToken = ensureHeartbeatToken(input, existing.heartbeatToken);
    const [updated] = await db
      .update(monitors)
      .set({
        ...values,
        heartbeatToken,
        nextCheckAt: existing.isPaused ? existing.nextCheckAt : new Date(),
        updatedAt: new Date(),
      })
      .where(eq(monitors.id, id))
      .returning();
    await replaceTags(id, input.tags);
    await auditFromApi(ctx, req, {
      action: "monitor.updated",
      entityType: "monitor",
      entityId: id,
      before: {
        name: existing.name,
        type: existing.type,
        target: existing.target,
        intervalSeconds: existing.intervalSeconds,
      },
      after: {
        name: updated.name,
        type: updated.type,
        target: updated.target,
        intervalSeconds: updated.intervalSeconds,
      },
    });
    return apiOk({
      monitor: monitorDto(updated, input.tags, null, { includeSecrets: true }),
    });
  } catch (error) {
    return apiError(error);
  }
}

export async function DELETE(req: Request, { params }: Params) {
  try {
    const ctx = await requireApiContext(req, "monitors:delete");
    const { id } = await params;
    const db = getDb();
    const [existing] = await db
      .select()
      .from(monitors)
      .where(and(eq(monitors.id, id), eq(monitors.workspaceId, ctx.workspace.id), isNull(monitors.deletedAt)))
      .limit(1);
    if (!existing) throw new ApiError(404, "Monitor not found", "monitor_not_found");

    await db.transaction(async (tx) => {
      await tx
        .update(monitorStatusHistory)
        .set({ endedAt: new Date() })
        .where(and(eq(monitorStatusHistory.monitorId, id), isNull(monitorStatusHistory.endedAt)));
      await tx
        .update(monitors)
        .set({
          deletedAt: new Date(),
          isPaused: true,
          currentStatus: "paused",
          nextCheckAt: null,
          updatedAt: new Date(),
        })
        .where(eq(monitors.id, id));
    });

    await auditFromApi(ctx, req, {
      action: "monitor.deleted",
      entityType: "monitor",
      entityId: id,
      before: { name: existing.name, type: existing.type, target: existing.target },
      metadata: { softDelete: true, incidentsPreserved: true },
    });
    return apiOk({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
