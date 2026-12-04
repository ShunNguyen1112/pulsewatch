import { describe, expect, it } from "vitest";
import { can } from "@/lib/permissions";

describe("role permissions", () => {
  it("allows viewers to read but not mutate", () => {
    expect(can("viewer", "monitors:read")).toBe(true);
    expect(can("viewer", "monitors:create")).toBe(false);
    expect(can("viewer", "incidents:update")).toBe(false);
    expect(can("viewer", "channels:manage")).toBe(false);
  });

  it("allows operators to operate monitors and incidents but not manage channels or members", () => {
    expect(can("operator", "monitors:create")).toBe(true);
    expect(can("operator", "incidents:update")).toBe(true);
    expect(can("operator", "maintenance:manage")).toBe(true);
    expect(can("operator", "channels:manage")).toBe(false);
    expect(can("operator", "members:invite")).toBe(false);
  });

  it("reserves owner-only operations for owners", () => {
    expect(can("admin", "members:update")).toBe(true);
    expect(can("admin", "workspace:delete")).toBe(false);
    expect(can("owner", "workspace:delete")).toBe(true);
    expect(can("owner", "api_keys:manage")).toBe(true);
  });

  it("rejects unknown or missing roles", () => {
    expect(can(null, "monitors:read")).toBe(false);
    expect(can(undefined, "workspace:read")).toBe(false);
  });
});
