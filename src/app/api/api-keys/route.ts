import { and, eq, isNull } from "drizzle-orm";
import { getDb } from "@/db";
import { apiKeys } from "@/db/schema";
import { ApiError, apiError, apiOk, assertSameOrigin, parseJson, requireApiContext } from "@/lib/api";
import { auditFromApi } from "@/lib/audit";
import { generateApiKey } from "@/lib/crypto";
import { apiKeyInputSchema } from "@/lib/validation";

export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    const ctx = await requireApiContext(req, "api_keys:manage");
    const rows = await getDb()
      .select({
        id: apiKeys.id,
        name: apiKeys.name,
        keyPrefix: apiKeys.keyPrefix,
        scopes: apiKeys.scopes,
        lastUsedAt: apiKeys.lastUsedAt,
        expiresAt: apiKeys.expiresAt,
        revokedAt: apiKeys.revokedAt,
        createdAt: apiKeys.createdAt,
      })
      .from(apiKeys)
      .where(eq(apiKeys.workspaceId, ctx.workspace.id));
    return apiOk({ keys: rows });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const ctx = await requireApiContext(req, "api_keys:manage");
    if (ctx.isApiKey) throw new ApiError(403, "API keys cannot create API keys", "forbidden");
    const input = await parseJson(req, apiKeyInputSchema);
    const generated = generateApiKey();
    const [key] = await getDb()
      .insert(apiKeys)
      .values({
        workspaceId: ctx.workspace.id,
        name: input.name,
        keyPrefix: generated.prefix,
        keyHash: generated.hash,
        scopes: input.scopes,
        expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
        createdBy: ctx.actorId,
      })
      .returning();
    await auditFromApi(ctx, req, {
      action: "api_key.created",
      entityType: "api_key",
      entityId: key.id,
      after: { name: key.name, scopes: key.scopes, prefix: key.keyPrefix },
    });
    return apiOk({ key: { ...key, keyHash: undefined }, rawKey: generated.raw }, { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}

export async function DELETE(req: Request) {
  try {
    assertSameOrigin(req);
    const ctx = await requireApiContext(req, "api_keys:manage");
    const url = new URL(req.url);
    const id = url.searchParams.get("id");
    if (!id) throw new ApiError(400, "API key id is required", "missing_id");
    const [key] = await getDb()
      .select()
      .from(apiKeys)
      .where(and(eq(apiKeys.id, id), eq(apiKeys.workspaceId, ctx.workspace.id), isNull(apiKeys.revokedAt)))
      .limit(1);
    if (!key) throw new ApiError(404, "API key not found", "key_not_found");
    await getDb().update(apiKeys).set({ revokedAt: new Date() }).where(eq(apiKeys.id, id));
    await auditFromApi(ctx, req, {
      action: "api_key.revoked",
      entityType: "api_key",
      entityId: id,
      before: { name: key.name, prefix: key.keyPrefix },
    });
    return apiOk({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
