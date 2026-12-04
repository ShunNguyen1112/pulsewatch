import { and, eq, inArray } from "drizzle-orm";
import bcrypt from "bcryptjs";
import { getDb } from "@/db";
import { monitors, statusPageMonitors, statusPages } from "@/db/schema";
import { ApiError, apiError, apiOk, assertSameOrigin, parseJson, requireApiContext } from "@/lib/api";
import { auditFromApi } from "@/lib/audit";
import { statusPageInputSchema } from "@/lib/validation";

export const runtime = "nodejs";
type Params = { params: Promise<{ id: string }> };

async function load(workspaceId: string, id: string) {
  return (
    await getDb()
      .select()
      .from(statusPages)
      .where(and(eq(statusPages.id, id), eq(statusPages.workspaceId, workspaceId)))
      .limit(1)
  )[0];
}

export async function GET(req: Request, { params }: Params) {
  try {
    const ctx = await requireApiContext(req, "status_pages:read");
    const { id } = await params;
    const page = await load(ctx.workspace.id, id);
    if (!page) throw new ApiError(404, "Status page not found", "status_page_not_found");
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
      .where(eq(statusPageMonitors.statusPageId, id));
    return apiOk({
      page: { ...page, passwordHash: undefined, hasPassword: Boolean(page.passwordHash), monitors: links },
    });
  } catch (error) {
    return apiError(error);
  }
}

export async function PATCH(req: Request, { params }: Params) {
  try {
    assertSameOrigin(req);
    const ctx = await requireApiContext(req, "status_pages:manage");
    const { id } = await params;
    const existing = await load(ctx.workspace.id, id);
    if (!existing) throw new ApiError(404, "Status page not found", "status_page_not_found");
    const input = await parseJson(req, statusPageInputSchema);
    const db = getDb();
    if (input.slug !== existing.slug) {
      const [taken] = await db.select({ id: statusPages.id }).from(statusPages).where(eq(statusPages.slug, input.slug)).limit(1);
      if (taken) throw new ApiError(409, "That status page URL is already in use", "slug_taken");
    }
    if (input.customDomain && input.customDomain !== existing.customDomain) {
      const [taken] = await db
        .select({ id: statusPages.id })
        .from(statusPages)
        .where(eq(statusPages.customDomain, input.customDomain))
        .limit(1);
      if (taken) throw new ApiError(409, "That custom domain is already in use", "domain_taken");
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
    const passwordHash = input.password ? await bcrypt.hash(input.password, 12) : existing.passwordHash;
    const updated = await db.transaction(async (tx) => {
      const [page] = await tx
        .update(statusPages)
        .set({
          name: input.name,
          slug: input.slug,
          description: input.description || null,
          visibility: input.visibility,
          isPublished: input.isPublished,
          logoUrl: input.logoUrl || null,
          brandColor: input.brandColor,
          customDomain: input.customDomain || null,
          passwordHash,
          updatedAt: new Date(),
        })
        .where(eq(statusPages.id, id))
        .returning();
      await tx.delete(statusPageMonitors).where(eq(statusPageMonitors.statusPageId, id));
      if (input.monitors.length) {
        await tx.insert(statusPageMonitors).values(
          input.monitors.map((m) => ({
            statusPageId: id,
            monitorId: m.monitorId,
            displayName: m.displayName || null,
            groupName: m.groupName || null,
            sortOrder: m.sortOrder,
          })),
        );
      }
      return page;
    });
    await auditFromApi(ctx, req, {
      action: "status_page.updated",
      entityType: "status_page",
      entityId: id,
      before: { name: existing.name, slug: existing.slug, visibility: existing.visibility, isPublished: existing.isPublished },
      after: { name: updated.name, slug: updated.slug, visibility: updated.visibility, isPublished: updated.isPublished },
    });
    return apiOk({ page: { ...updated, passwordHash: undefined, hasPassword: Boolean(updated.passwordHash) } });
  } catch (error) {
    return apiError(error);
  }
}

export async function DELETE(req: Request, { params }: Params) {
  try {
    assertSameOrigin(req);
    const ctx = await requireApiContext(req, "status_pages:manage");
    const { id } = await params;
    const existing = await load(ctx.workspace.id, id);
    if (!existing) throw new ApiError(404, "Status page not found", "status_page_not_found");
    await getDb().delete(statusPages).where(eq(statusPages.id, id));
    await auditFromApi(ctx, req, {
      action: "status_page.deleted",
      entityType: "status_page",
      entityId: id,
      before: { name: existing.name, slug: existing.slug },
    });
    return apiOk({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
