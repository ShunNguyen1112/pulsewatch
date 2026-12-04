import { describe, expect, it } from "vitest";
import { decryptJson, decryptSecret, encryptJson, encryptSecret, generateApiKey, sha256 } from "@/lib/crypto";

describe("secret storage", () => {
  it("round-trips AES-256-GCM encrypted values", () => {
    const plaintext = "bot-token-1234567890";
    const encrypted = encryptSecret(plaintext);
    expect(encrypted.startsWith("enc:v1:")).toBe(true);
    expect(encrypted).not.toContain(plaintext);
    expect(decryptSecret(encrypted)).toBe(plaintext);
  });

  it("round-trips JSON configuration", () => {
    const config = { recipients: ["ops@example.com"], nested: { value: 42 } };
    const encrypted = encryptJson(config);
    expect(decryptJson<typeof config>(encrypted)).toEqual(config);
  });

  it("rejects tampered ciphertext", () => {
    const encrypted = encryptSecret("sensitive");
    const parts = encrypted.split(":");
    const last = parts[parts.length - 1]!;
    parts[parts.length - 1] = `${last.slice(0, -2)}AA`;
    expect(() => decryptSecret(parts.join(":"))).toThrow();
  });

  it("generates hashed API keys with a recognizable prefix", () => {
    const key = generateApiKey();
    expect(key.raw.startsWith("pw_live_")).toBe(true);
    expect(key.prefix).toHaveLength(15);
    expect(key.hash).toBe(sha256(key.raw));
  });
});
