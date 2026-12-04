import { and, desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import {
  incidents,
  incidentEvents,
  incidentNotes,
  monitors,
  statusPageIncidents,
  statusPageMonitors,
  statusPages,
  users,
  workspaceMembers,
} from "@/db/schema";
import { ApiError, apiError, apiOk, assertSameOrigin, parseJson, requireApiContext } from "@/lib/api";
import { auditFromApi } from "@/lib/audit";
import { incidentActionSchema } from "@/lib/validation";

export const runtime = "nodejs";
type Params = { params: Promise<{ id: string }> };

async function loadIncident(workspaceId: string, id: string) {
  const [row] = await getDb()
    .select({ incident: incidents, monitor: monitors })
    .from(incidents)
    .innerJoin(monitors, eq(incidents.monitorId, monitors.id))
    .where(and(eq(incidents.id, id), eq(incidents.workspaceId, workspaceId)))
    .limit(1);
  return row ?? null;
}

export async function GET(req: Request, { params }: Params) {
  try {
    const ctx = await requireApiContext(req, "incidents:read");
    const { id } = await params;
    const row = await loadIncident(ctx.workspace.id, id);
    if (!row) throw new ApiError(404, "Incident not found", "incident_not_found");
    const db = getDb();

    const [events, notes, members, pages] = await Promise.all([
      db
        .select({
          id: incidentEvents.id,
          type: incidentEvents.type,
          message: incidentEvents.message,
          actorId: incidentEvents.actorId,
          actorLabel: incidentEvents.actorLabel,
          metadata: incidentEvents.metadata,
          isPublic: incidentEvents.isPublic,
          createdAt: incidentEvents.createdAt,
        })
        .from(incidentEvents)
        .where(eq(incidentEvents.incidentId, id))
        .orderBy(desc(incidentEvents.createdAt)),
      ctx.role === "viewer"
        ? Promise.resolve([])
        : db
            .select({
              id: incidentNotes.id,
              body: incidentNotes.body,
              isInternal: incidentNotes.isInternal,
              createdAt: incidentNotes.createdAt,
              authorName: users.name,
            })
            .from(incidentNotes)
            .leftJoin(users, eq(incidentNotes.authorId, users.id))
            .where(eq(incidentNotes.incidentId, id))
            .orderBy(desc(incidentNotes.createdAt)),
      db
        .select({ id: users.id, name: users.name, email: users.email, role: workspaceMembers.role })
        .from(workspaceMembers)
        .innerJoin(users, eq(workspaceMembers.userId, users.id))
        .where(eq(workspaceMembers.workspaceId, ctx.workspace.id)),
      db
        .select({ id: statusPages.id, name: statusPages.name, slug: statusPages.slug })
        .from(statusPages)
        .innerJoin(statusPageMonitors, eq(statusPageMonitors.statusPageId, statusPages.id))
        .where(and(eq(statusPages.workspaceId, ctx.workspace.id), eq(statusPageMonitors.monitorId, row.incident.monitorId))),
    ]);

    return apiOk({
      incident: {
        ...row.incident,
        monitor: {
          id: row.monitor.id,
          name: row.monitor.name,
          type: row.monitor.type,
          target: row.monitor.target,
          intervalSeconds: row.monitor.intervalSeconds,
          currentStatus: row.monitor.currentStatus,
          description: row.monitor.description,
          groupId: row.monitor.groupId,
        },
      },
      events,
      notes,
      members,
      statusPages: pages,
      permissions: {
        manage: ctx.role !== "viewer",
        delete: ["owner", "admin"].includes(ctx.role),
      },
    });
  } catch (error) {
    return apiError(error);
  }
}

export async function PATCH(req: Request, { params }: Params) {
  try {
    assertSameOrigin(req);
    const ctx = await requireApiContext(req, "incidents:update");
    const { id } = await params;
    const input = await parseJson(req, incidentActionSchema);
    const row = await loadIncident(ctx.workspace.id, id);
    if (!row) throw new ApiError(404, "Incident not found", "incident_not_found");
    const db = getDb();
    const incident = row.incident;
    const now = new Date();
    const actorLabel = ctx.actorLabel;

    if (input.action === "acknowledge") {
      if (incident.status === "resolved") throw new ApiError(409, "Resolved incidents cannot be acknowledged", "incident_resolved");
      const [updated] = await db
        .update(incidents)
        .set({ status: "acknowledged", acknowledgedAt: now, acknowledgedBy: ctx.actorId, updatedAt: now })
        .where(eq(incidents.id, id))
        .returning();
      await db.insert(incidentEvents).values({
        incidentId: id,
        type: "acknowledged",
        message: `Incident acknowledged by ${actorLabel}.`,
        actorId: ctx.actorId,
        actorLabel,
        isPublic: false,
      });
      await auditFromApi(ctx, req, {
        action: "incident.acknowledged",
        entityType: "incident",
        entityId: id,
        before: { status: incident.status },
        after: { status: "acknowledged" },
      });
      return apiOk({ incident: updated });
    }

    if (input.action === "assign") {
      let assignee: { name: string } | null = null;
      if (input.userId) {
        const [member] = await db
          .select({ name: users.name })
          .from(workspaceMembers)
          .innerJoin(users, eq(workspaceMembers.userId, users.id))
          .where(and(eq(workspaceMembers.workspaceId, ctx.workspace.id), eq(workspaceMembers.userId, input.userId)))
          .limit(1);
        if (!member) throw new ApiError(400, "Assignee must be a member of this workspace", "invalid_assignee");
        assignee = member;
      }
      const [updated] = await db
        .update(incidents)
        .set({ assignedTo: input.userId, updatedAt: now })
        .where(eq(incidents.id, id))
        .returning();
      await db.insert(incidentEvents).values({
        incidentId: id,
        type: "assigned",
        message: assignee ? `Incident assigned to ${assignee.name}.` : "Incident unassigned.",
        actorId: ctx.actorId,
        actorLabel,
        metadata: { assignedTo: input.userId },
      });
      await auditFromApi(ctx, req, {
        action: "incident.assigned",
        entityType: "incident",
        entityId: id,
        before: { assignedTo: incident.assignedTo },
        after: { assignedTo: input.userId },
      });
      return apiOk({ incident: updated });
    }

    if (input.action === "severity") {
      const [updated] = await db
        .update(incidents)
        .set({ severity: input.severity, updatedAt: now })
        .where(eq(incidents.id, id))
        .returning();
      await db.insert(incidentEvents).values({
        incidentId: id,
        type: "severity_changed",
        message: `Severity changed from ${incident.severity.toUpperCase()} to ${input.severity.toUpperCase()}.`,
        actorId: ctx.actorId,
        actorLabel,
        metadata: { from: incident.severity, to: input.severity },
      });
      await auditFromApi(ctx, req, {
        action: "incident.severity_changed",
        entityType: "incident",
        entityId: id,
        before: { severity: incident.severity },
        after: { severity: input.severity },
      });
      return apiOk({ incident: updated });
    }

    if (input.action === "root_cause") {
      const [updated] = await db
        .update(incidents)
        .set({
          rootCause: input.rootCause,
          downtimeClassification: input.downtimeClassification,
          updatedAt: now,
        })
        .where(eq(incidents.id, id))
        .returning();
      await db.insert(incidentEvents).values({
        incidentId: id,
        type: "root_cause_changed",
        message: `Root cause set to ${input.rootCause.replaceAll("_", " ")}; downtime classified as ${input.downtimeClassification.replaceAll("_", " ")}.`,
        actorId: ctx.actorId,
        actorLabel,
        metadata: { rootCause: input.rootCause, downtimeClassification: input.downtimeClassification },
      });
      await auditFromApi(ctx, req, {
        action: "incident.downtime_classified",
        entityType: "incident",
        entityId: id,
        before: { rootCause: incident.rootCause, downtimeClassification: incident.downtimeClassification },
        after: { rootCause: input.rootCause, downtimeClassification: input.downtimeClassification },
        metadata: { affectsKpi: true },
      });
      return apiOk({ incident: updated });
    }

    if (input.action === "note") {
      const [note] = await db
        .insert(incidentNotes)
        .values({
          incidentId: id,
          authorId: ctx.actorId,
          body: input.body,
          isInternal: input.isInternal,
        })
        .returning();
      await db.insert(incidentEvents).values({
        incidentId: id,
        type: "note",
        message: "Internal note added.",
        actorId: ctx.actorId,
        actorLabel,
        isPublic: false,
      });
      return apiOk({ note });
    }

    if (input.action === "resolve") {
      if (incident.status === "resolved") throw new ApiError(409, "Incident is already resolved", "already_resolved");
      const duration = Math.max(0, Math.round((now.getTime() - new Date(incident.startedAt).getTime()) / 1000));
      const [updated] = await db
        .update(incidents)
        .set({
          status: "resolved",
          resolvedAt: now,
          resolvedBy: ctx.actorId,
          durationSeconds: duration,
          resolutionNotes: input.resolutionNotes || incident.resolutionNotes,
          rootCause: input.rootCause ?? incident.rootCause,
          downtimeClassification: input.downtimeClassification ?? incident.downtimeClassification,
          updatedAt: now,
        })
        .where(eq(incidents.id, id))
        .returning();
      await db.insert(incidentEvents).values({
        incidentId: id,
        type: "recovered",
        message: input.resolutionNotes || "Incident resolved manually.",
        actorId: ctx.actorId,
        actorLabel,
        isPublic: true,
      });
      await auditFromApi(ctx, req, {
        action: "incident.resolved",
        entityType: "incident",
        entityId: id,
        before: { status: incident.status },
        after: { status: "resolved", durationSeconds: duration },
      });
      return apiOk({ incident: updated });
    }

    if (input.action === "public_update") {
      let targets: Array<{ id: string }> = [];
      if (input.statusPageId) {
        const [page] = await db
          .select({ id: statusPages.id })
          .from(statusPages)
          .innerJoin(statusPageMonitors, eq(statusPageMonitors.statusPageId, statusPages.id))
          .where(
            and(
              eq(statusPages.id, input.statusPageId),
              eq(statusPages.workspaceId, ctx.workspace.id),
              eq(statusPageMonitors.monitorId, incident.monitorId),
            ),
          )
          .limit(1);
        if (!page) throw new ApiError(400, "Status page not found or does not include this monitor", "invalid_status_page");
        targets = [page];
      } else {
        targets = await db
          .select({ id: statusPages.id })
          .from(statusPages)
          .innerJoin(statusPageMonitors, eq(statusPageMonitors.statusPageId, statusPages.id))
          .where(and(eq(statusPages.workspaceId, ctx.workspace.id), eq(statusPageMonitors.monitorId, incident.monitorId)));
      }
      for (const page of targets) {
        await db.insert(statusPageIncidents).values({
          statusPageId: page.id,
          incidentId: id,
          title: input.title,
          body: input.body,
          status: input.status,
          isPublished: true,
          createdBy: ctx.actorId,
        });
      }
      await db.insert(incidentEvents).values({
        incidentId: id,
        type: "public_update",
        message: input.body,
        actorId: ctx.actorId,
        actorLabel,
        metadata: { title: input.title, status: input.status, statusPages: targets.map((p) => p.id) },
        isPublic: true,
      });
      await auditFromApi(ctx, req, {
        action: "incident.public_update_published",
        entityType: "incident",
        entityId: id,
        metadata: { statusPages: targets.length },
      });
      return apiOk({ ok: true, publishedTo: targets.length });
    }

    throw new ApiError(400, "Unsupported incident action", "invalid_action");
  } catch (error) {
    return apiError(error);
  }
}
