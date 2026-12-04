import { describe, expect, it } from "vitest";
import { monitorInputSchema } from "@/lib/validation";

const base = {
  name: "API",
  type: "http" as const,
  target: "https://example.com/health",
  method: "GET" as const,
  intervalSeconds: 60,
  timeoutMs: 10000,
  expectedStatusCodes: [200],
  auth: { type: "none" as const },
  keywordCaseSensitive: false,
  failureThreshold: 3,
  recoveryThreshold: 2,
  tags: [],
  agentId: "public",
  allowPrivateTargets: false,
  config: {},
};

describe("monitor validation", () => {
  it("accepts a valid HTTP monitor", () => {
    expect(monitorInputSchema.safeParse(base).success).toBe(true);
  });

  it("rejects URL credentials and non-HTTP schemes", () => {
    expect(monitorInputSchema.safeParse({ ...base, target: "https://user:pass@example.com" }).success).toBe(false);
    expect(monitorInputSchema.safeParse({ ...base, target: "ftp://example.com" }).success).toBe(false);
  });

  it("requires a keyword for keyword monitors", () => {
    const result = monitorInputSchema.safeParse({ ...base, type: "keyword" });
    expect(result.success).toBe(false);
  });

  it("validates TCP ports", () => {
    const result = monitorInputSchema.safeParse({
      ...base,
      type: "tcp",
      target: "example.com",
      config: { port: 70000 },
    });
    expect(result.success).toBe(false);
  });

  it("rejects unsupported intervals", () => {
    expect(monitorInputSchema.safeParse({ ...base, intervalSeconds: 45 }).success).toBe(false);
  });

  it("requires basic auth credentials when basic auth is selected", () => {
    expect(
      monitorInputSchema.safeParse({ ...base, auth: { type: "basic", username: "u" } }).success,
    ).toBe(false);
  });
});
