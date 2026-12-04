import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { apiKeys, workspaceMembers, workspaces } from "@/db/schema";
import { and, eq, isNull, or, gt } from "drizzle-orm";
import { getSessionContext } from "@/lib/session";
import { can, type Permission } from "@/lib/permissions";
import { sha256 } from "@/lib/crypto";
import { getRequestIp } from "@/lib/http";
import { rateLimit } from "@/lib/rate-limit";
import type { MemberRole, Workspace } from "@/db/schema";

export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;
  constructor(status: number, message: string, code = "error", details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function apiOk<T>(data: T, init?: ResponseInit) {
  return NextResponse.json(data, {
    ...init,
    headers: {
      "Cache-Control": "no-store",
      ...(init?.headers ?? {}),
    },
  });
}

export function apiError(error: unknown) {
  if (error instanceof ApiError) {
    return NextResponse.json(
      { error: error.message, code: error.code, details: error.details },
      { status: error.status, headers: { "Cache-Control": "no-store" } },
    );
  }
  if (error instanceof z.ZodError) {
    return NextResponse.json(
      {
        error: "Validation failed",
        code: "validation_error",
        details: error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      },
      { status: 422, headers: { "Cache-Control": "no-store" } },
    );
  }
  console.error("[api] unhandled error", error);
  return NextResponse.json(
    { error: "Internal server error", code: "internal_error" },
    { status: 500, headers: { "Cache-Control": "no-store" } },
  );
}

export async function parseJson<T>(req: Request, schema: z.ZodType<T>): Promise<T> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    throw new ApiError(400, "Request body must be valid JSON", "invalid_json");
  }
  return schema.parse(body);
}

export function assertSameOrigin(req: Request): void {
  const auth = req.headers.get("authorization");
  if (auth?.startsWith("Bearer pw_live_")) return; // API-key requests are not cookie-authenticated.
  const origin = req.headers.get("origin");
  if (!origin) throw new ApiError(403, "Missing Origin header", "csrf_origin_missing");
  const allowed = new Set(
    [process.env.APP_URL, process.env.AUTH_URL, process.env.NEXTAUTH_URL]
      .filter(Boolean)
      .map((u) => new URL(u!).origin),
  );
  if (!allowed.has(origin)) throw new ApiError(403, "Cross-origin request blocked", "csrf_origin_invalid");
}

export type ApiContext = {
  workspace: Workspace;
  role: MemberRole;
  actorType: "user" | "api_key";
  actorId: string | null;
  actorLabel: string;
  isApiKey: boolean;
};

async function apiKeyContext(req: Request, permission: Permission): Promise<ApiContext | null> {
  const header = req.headers.get("authorization");
  if (!header?.startsWith("Bearer pw_live_")) return null;
  const raw = header.slice(7).trim();
  const db = getDb();
  const [row] = await db
    .select({ key: apiKeys, workspace: workspaces })
    .from(apiKeys)
    .innerJoin(workspaces, eq(workspaces.id, apiKeys.workspaceId))
    .where(
      and(
        eq(apiKeys.keyHash, sha256(raw)),
        isNull(apiKeys.revokedAt),
        or(isNull(apiKeys.expiresAt), gt(apiKeys.expiresAt, new Date())),
      ),
    )
    .limit(1);
  if (!row) throw new ApiError(401, "Invalid or expired API key", "invalid_api_key");

  const scope = row.key.scopes.includes("write") ? "operator" : "viewer";
  const role = scope as MemberRole;
  if (!can(role, permission)) throw new ApiError(403, "API key scope does not allow this operation", "forbidden");

  await db
    .update(apiKeys)
    .set({ lastUsedAt: new Date() })
    .where(eq(apiKeys.id, row.key.id));

  const workspace = row.workspace;
  if (!workspace) throw new ApiError(401, "API key workspace is unavailable", "invalid_api_key");
  return {
    workspace,
    role,
    actorType: "api_key",
    actorId: row.key.id,
    actorLabel: `API key ${row.key.name}`,
    isApiKey: true,
  };
}

/** Authenticate a route handler with either a browser session or a scoped API key. */
export async function requireApiContext(req: Request, permission: Permission): Promise<ApiContext> {
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method.toUpperCase())) {
    assertSameOrigin(req);
  }
  const ip = getRequestIp(req);
  const limit = await rateLimit(`api:${ip}`, 600, 60);
  if (!limit.allowed) {
    throw new ApiError(429, "Too many API requests", "rate_limited", {
      retryAfterSeconds: limit.retryAfterSeconds,
    });
  }

  const byKey = await apiKeyContext(req, permission);
  if (byKey) return byKey;

  const ctx = await getSessionContext();
  if (!ctx) throw new ApiError(401, "Authentication required", "unauthenticated");
  if (!can(ctx.role, permission)) throw new ApiError(403, "You do not have permission to do that", "forbidden");
  return {
    workspace: ctx.workspace,
    role: ctx.role,
    actorType: "user",
    actorId: ctx.user.id,
    actorLabel: ctx.user.email,
    isApiKey: false,
  };
}

export async function assertWorkspaceMember(workspaceId: string, userId: string) {
  const db = getDb();
  const [row] = await db
    .select({ role: workspaceMembers.role })
    .from(workspaceMembers)
    .where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId)))
    .limit(1);
  if (!row) throw new ApiError(403, "You are not a member of this workspace", "forbidden");
  return row.role;
}
