import { describe, expect, it } from "vitest";
import { resolvePeriod, slaPeriodRange } from "@/lib/periods";

const now = new Date("2026-12-04T10:00:00.000Z");

describe("report periods", () => {
  it("resolves day, week, month, quarter and year boundaries", () => {
    const day = resolvePeriod("day", { now });
    expect(day.from.toISOString()).toBe("2026-12-04T00:00:00.000Z");
    const week = resolvePeriod("week", { now });
    expect(week.from.getUTCDay()).toBe(1);
    const month = resolvePeriod("month", { now });
    expect(month.from.toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(month.to.getTime()).toBeLessThanOrEqual(now.getTime());
    const quarter = resolvePeriod("quarter", { now });
    expect(quarter.from.toISOString()).toBe("2026-10-01T00:00:00.000Z");
    expect(quarter.to.getTime()).toBeLessThanOrEqual(now.getTime());
    const year = resolvePeriod("year", { now });
    expect(year.from.toISOString()).toBe("2026-01-01T00:00:00.000Z");
    expect(year.to.getTime()).toBeLessThanOrEqual(now.getTime());
  });

  it("resolves SLA periods", () => {
    expect(slaPeriodRange("monthly", now).from.toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(slaPeriodRange("quarterly", now).from.toISOString()).toBe("2026-10-01T00:00:00.000Z");
    expect(slaPeriodRange("yearly", now).from.toISOString()).toBe("2026-01-01T00:00:00.000Z");
  });

  it("rejects inverted custom ranges", () => {
    expect(() =>
      resolvePeriod("custom", { now, from: "2026-12-04T00:00:00Z", to: "2026-12-01T00:00:00Z" }),
    ).toThrow();
  });
});
