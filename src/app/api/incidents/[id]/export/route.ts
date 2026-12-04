import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { incidentEvents, incidentNotes, incidents, monitors, users } from "@/db/schema";
import { ApiError, apiError, requireApiContext } from "@/lib/api";
import { toCsv } from "@/lib/utils";

export const runtime = "nodejs";
type Params = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Params) {
  try {
    const ctx = await requireApiContext(req, "incidents:read");
    const { id } = await params;
    const db = getDb();
    const [row] = await db
      .select({ incident: incidents, monitor: monitors })
      .from(incidents)
      .innerJoin(monitors, eq(incidents.monitorId, monitors.id))
      .where(and(eq(incidents.id, id), eq(incidents.workspaceId, ctx.workspace.id)))
      .limit(1);
    if (!row) throw new ApiError(404, "Incident not found", "incident_not_found");
    const [events, notes] = await Promise.all([
      db
        .select({
          type: incidentEvents.type,
          message: incidentEvents.message,
          actor: incidentEvents.actorLabel,
          createdAt: incidentEvents.createdAt,
          isPublic: incidentEvents.isPublic,
        })
        .from(incidentEvents)
        .where(eq(incidentEvents.incidentId, id))
        .orderBy(incidentEvents.createdAt),
      db
        .select({ body: incidentNotes.body, createdAt: incidentNotes.createdAt, author: users.name })
        .from(incidentNotes)
        .leftJoin(users, eq(incidentNotes.authorId, users.id))
        .where(eq(incidentNotes.incidentId, id))
        .orderBy(incidentNotes.createdAt),
    ]);
    const incident = row.incident;
    const summary = [
      ["Incident", `INC-${incident.number}`],
      ["Title", incident.title],
      ["Monitor", row.monitor.name],
      ["Monitor type", row.monitor.type],
      ["Status", incident.status],
      ["Severity", incident.severity.toUpperCase()],
      ["Started", new Date(incident.startedAt).toISOString()],
      ["Detected", new Date(incident.detectedAt).toISOString()],
      ["Acknowledged", incident.acknowledgedAt ? new Date(incident.acknowledgedAt).toISOString() : ""],
      ["Resolved", incident.resolvedAt ? new Date(incident.resolvedAt).toISOString() : ""],
      ["Duration seconds", incident.durationSeconds ?? ""],
      ["Error type", incident.errorType ?? ""],
      ["Root cause", incident.rootCause],
      ["Downtime classification", incident.downtimeClassification],
      ["Resolution notes", incident.resolutionNotes ?? ""],
    ];
    const lines: string[] = [];
    lines.push("PulseWatch incident export");
    lines.push(summary.map(([k, v]) => `${k},${JSON.stringify(String(v))}`).join("\r\n"));
    lines.push("");
    lines.push("Timeline");
    lines.push(toCsv(events.map((e) => ({ ...e, createdAt: new Date(e.createdAt).toISOString() })), ["createdAt", "type", "actor", "message", "isPublic"]));
    lines.push("");
    lines.push("Internal notes");
    lines.push(toCsv(notes.map((n) => ({ ...n, createdAt: new Date(n.createdAt).toISOString() })), ["createdAt", "author", "body"]));
    return new Response(lines.join("\r\n"), {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="INC-${incident.number}-history.csv"`,
        "cache-control": "no-store",
      },
    });
  } catch (error) {
    return apiError(error);
  }
}
