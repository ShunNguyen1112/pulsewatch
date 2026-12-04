import { getDb } from "@/db";
import { auditLogs } from "@/db/schema";
import type { MemberRole } from "@/db/schema";
import type { ApiContext } from "@/lib/api";

export type AuditInput = {
  workspaceId: string | null;
  actorId?: string | null;
  actorType?: "user" | "api_key" | "system" | "worker";
  actorLabel?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  ip?: string | null;
  userAgent?: string | null;
  metadata?: Record<string, unknown>;
};

export async function audit(input: AuditInput): Promise<void> {
  try {
    await getDb()
      .insert(auditLogs)
      .values({
        workspaceId: input.workspaceId,
        actorId: input.actorId ?? null,
        actorType: input.actorType ?? "system",
        actorLabel: input.actorLabel ?? null,
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId ?? null,
        before: input.before ?? null,
        after: input.after ?? null,
        ip: input.ip ?? null,
        userAgent: input.userAgent ?? null,
        metadata: input.metadata ?? {},
      });
  } catch (err) {
    // Audit failures must be visible, but should not destroy a successful user action.
    console.error("[audit] failed to write audit log", err);
  }
}

export async function auditFromApi(
  ctx: ApiContext,
  req: Request,
  input: Omit<AuditInput, "workspaceId" | "actorId" | "actorType" | "actorLabel" | "ip" | "userAgent">,
): Promise<void> {
  const { getRequestIp, getUserAgent } = await import("@/lib/http");
  await audit({
    ...input,
    workspaceId: ctx.workspace.id,
    actorId: ctx.actorId,
    actorType: ctx.actorType,
    actorLabel: ctx.actorLabel,
    ip: getRequestIp(req),
    userAgent: getUserAgent(req),
  });
}

export function roleRank(role: MemberRole): number {
  return { viewer: 0, operator: 1, admin: 2, owner: 3 }[role];
}
