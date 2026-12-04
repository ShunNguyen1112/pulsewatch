import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { monitorGroups, monitorTags, monitors, type Monitor, type MonitorType } from "@/db/schema";
import type { MonitorInput } from "@/lib/validation";
import { encryptJson, generateHeartbeatToken, decryptJson } from "@/lib/crypto";

export type MonitorDto = {
  id: string;
  workspaceId: string;
  groupId: string | null;
  groupName: string | null;
  name: string;
  type: MonitorType;
  target: string;
  method: string;
  intervalSeconds: number;
  timeoutMs: number;
  expectedStatusCodes: number[];
  headers: Record<string, string> | null;
  requestBody: string | null;
  authType: string;
  auth: Record<string, unknown> | null;
  expectedKeyword: string | null;
  keywordCaseSensitive: boolean;
  responseTimeThresholdMs: number | null;
  failureThreshold: number;
  recoveryThreshold: number;
  currentStatus: string;
  statusChangedAt: string | null;
  lastCheckedAt: string | null;
  nextCheckAt: string | null;
  lastResponseTimeMs: number | null;
  consecutiveFailures: number;
  consecutiveSuccesses: number;
  sslExpiresAt: string | null;
  domainExpiresAt: string | null;
  heartbeatToken: string | null;
  heartbeatIntervalSeconds: number;
  heartbeatGraceSeconds: number;
  lastHeartbeatAt: string | null;
  isPaused: boolean;
  description: string | null;
  config: Record<string, unknown>;
  agentId: string;
  allowPrivateTargets: boolean;
  tags: string[];
  createdAt: string;
  updatedAt: string;
};

export function monitorDto(
  monitor: Monitor,
  tags: string[] = [],
  groupName: string | null = null,
  options: { includeSecrets?: boolean } = {},
): MonitorDto {
  let headers: Record<string, string> | null = null;
  let auth: Record<string, unknown> | null = null;
  if (options.includeSecrets) {
    if (monitor.requestHeaders) {
      try {
        headers = decryptJson<Record<string, string>>(monitor.requestHeaders);
      } catch {
        headers = null;
      }
    }
    if (monitor.authConfig) {
      try {
        auth = decryptJson<Record<string, unknown>>(monitor.authConfig);
      } catch {
        auth = null;
      }
    }
  } else {
    headers = monitor.requestHeaders ? { "x-redacted": "Stored securely" } : null;
    auth = monitor.authType === "none" ? null : { type: monitor.authType, redacted: true };
  }
  return {
    id: monitor.id,
    workspaceId: monitor.workspaceId,
    groupId: monitor.groupId,
    groupName,
    name: monitor.name,
    type: monitor.type,
    target: monitor.target,
    method: monitor.method,
    intervalSeconds: monitor.intervalSeconds,
    timeoutMs: monitor.timeoutMs,
    expectedStatusCodes: monitor.expectedStatusCodes,
    headers,
    requestBody: monitor.requestBody,
    authType: monitor.authType,
    auth,
    expectedKeyword: monitor.expectedKeyword,
    keywordCaseSensitive: monitor.keywordCaseSensitive,
    responseTimeThresholdMs: monitor.responseTimeThresholdMs,
    failureThreshold: monitor.failureThreshold,
    recoveryThreshold: monitor.recoveryThreshold,
    currentStatus: monitor.currentStatus,
    statusChangedAt: monitor.statusChangedAt?.toISOString() ?? null,
    lastCheckedAt: monitor.lastCheckedAt?.toISOString() ?? null,
    nextCheckAt: monitor.nextCheckAt?.toISOString() ?? null,
    lastResponseTimeMs: monitor.lastResponseTimeMs,
    consecutiveFailures: monitor.consecutiveFailures,
    consecutiveSuccesses: monitor.consecutiveSuccesses,
    sslExpiresAt: monitor.sslExpiresAt?.toISOString() ?? null,
    domainExpiresAt: monitor.domainExpiresAt?.toISOString() ?? null,
    heartbeatToken: options.includeSecrets ? monitor.heartbeatToken : monitor.heartbeatToken ? "redacted" : null,
    heartbeatIntervalSeconds: monitor.heartbeatIntervalSeconds,
    heartbeatGraceSeconds: monitor.heartbeatGraceSeconds,
    lastHeartbeatAt: monitor.lastHeartbeatAt?.toISOString() ?? null,
    isPaused: monitor.isPaused,
    description: monitor.description,
    config: monitor.config ?? {},
    agentId: monitor.agentId,
    allowPrivateTargets: monitor.allowPrivateTargets,
    tags,
    createdAt: monitor.createdAt.toISOString(),
    updatedAt: monitor.updatedAt.toISOString(),
  };
}

export function monitorWriteValues(input: MonitorInput, workspaceId: string, actorId: string | null) {
  const authConfig =
    input.auth.type === "none"
      ? null
      : encryptJson({
          type: input.auth.type,
          username: input.auth.username,
          password: input.auth.password,
          token: input.auth.token,
        });
  return {
    workspaceId,
    name: input.name.trim(),
    type: input.type,
    target: input.target.trim(),
    method: input.method,
    intervalSeconds: input.intervalSeconds,
    timeoutMs: input.timeoutMs,
    expectedStatusCodes: input.expectedStatusCodes,
    requestHeaders: input.headers && Object.keys(input.headers).length > 0 ? encryptJson(input.headers) : null,
    requestBody: input.requestBody || null,
    authType: input.auth.type,
    authConfig,
    expectedKeyword: input.expectedKeyword || null,
    keywordCaseSensitive: input.keywordCaseSensitive,
    responseTimeThresholdMs: input.responseTimeThresholdMs ?? null,
    failureThreshold: input.failureThreshold,
    recoveryThreshold: input.recoveryThreshold,
    description: input.description || null,
    groupId: input.groupId || null,
    config: input.config,
    agentId: input.agentId,
    allowPrivateTargets: input.allowPrivateTargets,
    heartbeatIntervalSeconds: input.heartbeatIntervalSeconds ?? 300,
    heartbeatGraceSeconds: input.heartbeatGraceSeconds ?? 60,
    createdBy: actorId,
    updatedAt: new Date(),
  };
}

export async function assertGroupInWorkspace(groupId: string | null | undefined, workspaceId: string): Promise<void> {
  if (!groupId) return;
  const db = getDb();
  const [group] = await db
    .select({ id: monitorGroups.id })
    .from(monitorGroups)
    .where(and(eq(monitorGroups.id, groupId), eq(monitorGroups.workspaceId, workspaceId)))
    .limit(1);
  if (!group) throw new Error("Monitor group not found in this workspace");
}

export async function replaceTags(monitorId: string, tags: string[]): Promise<void> {
  const db = getDb();
  const unique = [...new Set(tags.map((t) => t.trim()).filter(Boolean))].slice(0, 20);
  await db.delete(monitorTags).where(eq(monitorTags.monitorId, monitorId));
  if (unique.length > 0) {
    await db.insert(monitorTags).values(unique.map((tag) => ({ monitorId, tag })));
  }
}

export function ensureHeartbeatToken(input: MonitorInput, existing?: string | null): string | null {
  if (input.type !== "heartbeat") return null;
  return existing || generateHeartbeatToken();
}

export async function findMonitor(workspaceId: string, monitorId: string) {
  const db = getDb();
  const [row] = await db
    .select()
    .from(monitors)
    .where(and(eq(monitors.id, monitorId), eq(monitors.workspaceId, workspaceId)))
    .limit(1);
  return row ?? null;
}
