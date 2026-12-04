import crypto from "node:crypto";
import { getEnv } from "./env";

const PREFIX = "enc:v1:";

function key(): Buffer {
  return Buffer.from(getEnv().APP_ENCRYPTION_KEY, "hex");
}

/** AES-256-GCM authenticated encryption for secrets at rest. */
export function encryptSecret(plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString("base64url")}:${tag.toString("base64url")}:${encrypted.toString("base64url")}`;
}

export function decryptSecret(value: string | null | undefined): string {
  if (!value) return "";
  if (!value.startsWith(PREFIX)) {
    throw new Error("Refusing to decrypt a value that is not in the expected encrypted format");
  }
  const [, , ivRaw, tagRaw, dataRaw] = value.split(":");
  if (!ivRaw || !tagRaw || !dataRaw) throw new Error("Malformed encrypted value");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key(), Buffer.from(ivRaw, "base64url"));
  decipher.setAuthTag(Buffer.from(tagRaw, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(dataRaw, "base64url")), decipher.final()]).toString("utf8");
}

export function encryptJson(value: unknown): string {
  return encryptSecret(JSON.stringify(value));
}

export function decryptJson<T>(value: string | null | undefined): T {
  return JSON.parse(decryptSecret(value)) as T;
}

export function sha256(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString("base64url");
}

export function timingSafeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

export function generateApiKey(): { raw: string; prefix: string; hash: string } {
  const raw = `pw_live_${crypto.randomBytes(24).toString("base64url")}`;
  return { raw, prefix: raw.slice(0, 15), hash: sha256(raw) };
}

export function generateHeartbeatToken(): string {
  return `hb_${crypto.randomBytes(24).toString("base64url")}`;
}

export function maskSecret(value: string, visible = 4): string {
  if (value.length <= visible) return "••••";
  return `${"•".repeat(Math.min(12, value.length - visible))}${value.slice(-visible)}`;
}
