import { and, eq, inArray } from "drizzle-orm";
import bcrypt from "bcryptjs";
import { getDb } from "@/db";
import { monitors, statusPageMonitors, statusPages } from "@/db/schema";
import { ApiError, apiError, apiOk, assertSameOrigin, parseJson, requireApiContext } from "@/lib/api";
import { auditFromApi } from "@/lib/audit";
import { statusPageInputSchema } from "@/lib/validation";
import { rateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";

async function pageDto(page: typeof statusPages.$inferSelect) {
  const links = await getDb()
    .select({
      monitorId: statusPageMonitors.monitorId,
      displayName: statusPageMonitors.displayName,
      groupName: statusPageMonitors.groupName,
      sortOrder: statusPageMonitors.sortOrder,
      monitorName: monitors.name,
      monitorStatus: monitors.currentStatus,
    })
    .from(statusPageMonitors)
    .innerJoin(monitors, eq(statusPageMonitors.monitorId, monitors.id))
    .where(eq(statusPageMonitors.statusPageId, page.id));
  return {
    ...page,
    passwordHash: undefined,
    hasPassword: Boolean(page.passwordHash),
    monitors: links,
  };
}

export async function GET(req: Request) {
  try {
    const ctx = await requireApiContext(req, "status_pages:read");
    const rows = await getDb()
      .select()
      .from(statusPages)
      .where(eq(statusPages.workspaceId, ctx.workspace.id))
      .orderBy(statusPages.createdAt);
    return apiOk({ pages: await Promise.all(rows.map(pageDto)) });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const ctx = await requireApiContext(req, "status_pages:manage");
    const limit = await rateLimit(`status-page-create:${ctx.workspace.id}`, 10, 3600);
    if (!limit.allowed) return Response.json({ error: "Too many status pages created" }, { status: 429 });
    const input = await parseJson(req, statusPageInputSchema);
    const db = getDb();

    const [existingSlug] = await db.select({ id: statusPages.id }).from(statusPages).where(eq(statusPages.slug, input.slug)).limit(1);
    if (existingSlug) throw new ApiError(409, "That status page URL is already in use", "slug_taken");
    if (input.customDomain) {
      const [existingDomain] = await db
        .select({ id: statusPages.id })
        .from(statusPages)
        .where(eq(statusPages.customDomain, input.customDomain))
        .limit(1);
      if (existingDomain) throw new ApiError(409, "That custom domain is already in use", "domain_taken");
    }
    const validMonitors = input.monitors.length
      ? await db
          .select({ id: monitors.id })
          .from(monitors)
          .where(and(eq(monitors.workspaceId, ctx.workspace.id), inArray(monitors.id, input.monitors.map((m) => m.monitorId))))
      : [];
    if (validMonitors.length !== new Set(input.monitors.map((m) => m.monitorId)).size) {
      throw new ApiError(400, "One or more selected monitors do not belong to this workspace", "invalid_monitors");
    }

    const passwordHash = input.password ? await bcrypt.hash(input.password, 12) : null;
    const page = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(statusPages)
        .values({
          workspaceId: ctx.workspace.id,
          name: input.name,
          slug: input.slug,
          description: input.description || null,
          visibility: input.visibility,
          isPublished: input.isPublished,
          logoUrl: input.logoUrl || null,
          brandColor: input.brandColor,
          customDomain: input.customDomain || null,
          passwordHash,
        })
        .returning();
      if (input.monitors.length) {
        await tx.insert(statusPageMonitors).values(
          input.monitors.map((m) => ({
            statusPageId: created.id,
            monitorId: m.monitorId,
            displayName: m.displayName || null,
            groupName: m.groupName || null,
            sortOrder: m.sortOrder,
          })),
        );
      }
      return created;
    });
    await auditFromApi(ctx, req, {
      action: "status_page.created",
      entityType: "status_page",
      entityId: page.id,
      after: { name: page.name, slug: page.slug, visibility: page.visibility, monitorCount: input.monitors.length },
    });
    return apiOk({ page: await pageDto(page) }, { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}
