import { decryptJson } from "@/lib/crypto";
import type { alertChannels } from "@/db/schema";

export function redactedChannel(channel: typeof alertChannels.$inferSelect) {
  let config: Record<string, unknown> = {};
  try {
    config = decryptJson<Record<string, unknown>>(channel.config);
  } catch {
    config = { error: "Configuration cannot be decrypted" };
  }
  const redacted: Record<string, unknown> = { ...config };
  for (const key of ["botToken", "secret", "password"]) {
    if (typeof redacted[key] === "string" && (redacted[key] as string).length > 0) {
      redacted[key] = `••••••••${(redacted[key] as string).slice(-4)}`;
    }
  }
  return {
    id: channel.id,
    workspaceId: channel.workspaceId,
    name: channel.name,
    type: channel.type,
    config: redacted,
    isActive: channel.isActive,
    verifiedAt: channel.verifiedAt,
    lastTestAt: channel.lastTestAt,
    lastError: channel.lastError,
    createdAt: channel.createdAt,
    updatedAt: channel.updatedAt,
  };
}
