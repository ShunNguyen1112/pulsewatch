import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { workspaceEmailSettings } from "@/db/schema";
import { decryptSecret } from "@/lib/crypto";

export type WorkspaceEmailConfig = {
  resendApiKey: string;
  resendFromEmail: string | null;
  keyLast4: string | null;
  lastError: string | null;
  updatedAt: Date | null;
};

/** Server-only: decrypts the workspace Resend key for the alert dispatcher. */
export async function getWorkspaceEmailConfig(workspaceId: string): Promise<WorkspaceEmailConfig> {
  const [row] = await getDb()
    .select()
    .from(workspaceEmailSettings)
    .where(eq(workspaceEmailSettings.workspaceId, workspaceId))
    .limit(1);
  const apiKey = row?.resendApiKey ? decryptSecret(row.resendApiKey) : "";
  return {
    resendApiKey: apiKey,
    resendFromEmail: row?.resendFromEmail ?? null,
    keyLast4: apiKey ? apiKey.slice(-4) : null,
    lastError: row?.resendLastError ?? null,
    updatedAt: row?.resendKeyUpdatedAt ?? null,
  };
}

export async function getWorkspaceEmailStatus(workspaceId: string): Promise<{
  configured: boolean;
  keyLast4: string | null;
  fromEmail: string | null;
  updatedAt: Date | null;
  lastError: string | null;
}> {
  const config = await getWorkspaceEmailConfig(workspaceId);
  return {
    configured: Boolean(config.resendApiKey),
    keyLast4: config.keyLast4,
    fromEmail: config.resendFromEmail,
    updatedAt: config.updatedAt,
    lastError: config.lastError,
  };
}
