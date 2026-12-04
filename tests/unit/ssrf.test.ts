import { describe, expect, it } from "vitest";
import { assertSafeUrl, isBlockedIp, SsrfError } from "@/lib/ssrf";

describe("SSRF protection", () => {
  it("blocks loopback, private, link-local and metadata addresses", () => {
    for (const ip of [
      "127.0.0.1",
      "127.10.0.2",
      "10.0.0.1",
      "172.16.4.2",
      "192.168.1.1",
      "169.254.169.254",
      "100.64.1.2",
      "0.0.0.0",
      "224.0.0.1",
      "::1",
      "fc00::1",
      "fe80::1",
      "::ffff:127.0.0.1",
    ]) {
      expect(isBlockedIp(ip), ip).toBe(true);
    }
  });

  it("allows public addresses", () => {
    for (const ip of ["1.1.1.1", "8.8.8.8", "2606:4700:4700::1111"]) {
      expect(isBlockedIp(ip), ip).toBe(false);
    }
  });

  it("rejects localhost hostnames", async () => {
    await expect(assertSafeUrl("http://localhost/admin")).rejects.toBeInstanceOf(SsrfError);
    await expect(assertSafeUrl("http://metadata.google.internal/")).rejects.toBeInstanceOf(SsrfError);
  });

  it("rejects non-HTTP schemes and embedded credentials", async () => {
    await expect(assertSafeUrl("file:///etc/passwd")).rejects.toBeInstanceOf(SsrfError);
    await expect(assertSafeUrl("gopher://example.com")).rejects.toBeInstanceOf(SsrfError);
    await expect(assertSafeUrl("https://user:pass@example.com")).rejects.toBeInstanceOf(SsrfError);
  });

  it("accepts a normal public HTTPS URL", async () => {
    const url = await assertSafeUrl("https://example.com/health");
    expect(url.hostname).toBe("example.com");
  });
});
