import { describe, expect, it } from "vitest";
import { decodeHistory, encodeHistory, type DailyBar } from "@/lib/history";

describe("compact uptime history", () => {
  it("encodes and decodes 90-day status bars", () => {
    const bars: DailyBar[] = Array.from({ length: 90 }, (_, index) => ({
      date: `2026-01-${String(index + 1).padStart(2, "0")}`,
      status: index === 2 ? "down" : index === 3 ? "degraded" : index === 4 ? "maintenance" : index < 2 ? "unknown" : "up",
      uptimePercent: null,
      downtimeSeconds: 0,
      maintenanceSeconds: 0,
      totalChecks: 0,
    }));
    const encoded = encodeHistory(bars);
    expect(encoded).toHaveLength(90);
    expect(encoded.slice(0, 6)).toBe("??DGMU");
    const decoded = decodeHistory(encoded, 90, new Date("2026-12-04T10:00:00Z"));
    expect(decoded).toHaveLength(90);
    expect(decoded[decoded.length - 1]!.date).toBe("2026-12-04");
    expect(decoded[decoded.length - 88]!.status).toBe("down");
  });

  it("treats missing history as unknown, not up", () => {
    const decoded = decodeHistory("", 3, new Date("2026-12-04T10:00:00Z"));
    expect(decoded.every((bar) => bar.status === "unknown")).toBe(true);
  });
});
