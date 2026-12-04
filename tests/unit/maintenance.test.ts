import { describe, expect, it } from "vitest";
import { isMaintenanceWindowActive } from "@/lib/maintenance";
import type { MaintenanceWindow } from "@/db/schema";

function window(overrides: Partial<MaintenanceWindow>): MaintenanceWindow {
  const base = new Date("2026-01-05T10:00:00.000Z");
  return {
    id: "00000000-0000-0000-0000-000000000001",
    workspaceId: "00000000-0000-0000-0000-000000000002",
    name: "Test",
    description: null,
    type: "once",
    startsAt: base,
    endsAt: new Date(base.getTime() + 3600_000),
    timezone: "UTC",
    rrule: null,
    suppressNotifications: true,
    isActive: true,
    createdBy: null,
    createdAt: base,
    updatedAt: base,
    ...overrides,
  };
}

describe("maintenance windows", () => {
  it("matches a one-time window", () => {
    const w = window({});
    expect(isMaintenanceWindowActive(w, new Date("2026-01-05T10:30:00.000Z"))).toBe(true);
    expect(isMaintenanceWindowActive(w, new Date("2026-01-05T11:30:00.000Z"))).toBe(false);
  });

  it("supports daily recurrence", () => {
    const w = window({ type: "recurring", rrule: "FREQ=DAILY" });
    expect(isMaintenanceWindowActive(w, new Date("2026-01-06T10:30:00.000Z"))).toBe(true);
    expect(isMaintenanceWindowActive(w, new Date("2026-01-06T12:30:00.000Z"))).toBe(false);
  });

  it("supports weekly recurrence on the same weekday", () => {
    const w = window({ type: "recurring", rrule: "FREQ=WEEKLY" });
    expect(isMaintenanceWindowActive(w, new Date("2026-01-12T10:30:00.000Z"))).toBe(true);
    expect(isMaintenanceWindowActive(w, new Date("2026-01-13T10:30:00.000Z"))).toBe(false);
  });

  it("does not match when paused", () => {
    const w = window({ isActive: false });
    expect(isMaintenanceWindowActive(w, new Date("2026-01-05T10:30:00.000Z"))).toBe(false);
  });
});
