import { desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { monitorGroups } from "@/db/schema";
import { apiError, apiOk, assertSameOrigin, parseJson, requireApiContext } from "@/lib/api";
import { auditFromApi } from "@/lib/audit";
import { groupInputSchema } from "@/lib/validation";

export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    const ctx = await requireApiContext(req, "monitors:read");
    const groups = await getDb()
      .select()
      .from(monitorGroups)
      .where(eq(monitorGroups.workspaceId, ctx.workspace.id))
      .orderBy(desc(monitorGroups.createdAt));
    return apiOk({ groups });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const ctx = await requireApiContext(req, "monitors:update");
    const input = await parseJson(req, groupInputSchema);
    const [group] = await getDb()
      .insert(monitorGroups)
      .values({
        workspaceId: ctx.workspace.id,
        name: input.name,
        color: input.color,
      })
      .returning();
    await auditFromApi(ctx, req, {
      action: "monitor_group.created",
      entityType: "monitor_group",
      entityId: group.id,
      after: { name: group.name },
    });
    return apiOk({ group }, { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}
