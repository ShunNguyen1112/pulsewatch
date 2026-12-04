import type { MemberRole } from "@/db/schema";

export const PERMISSIONS = {
  "workspace:read": ["owner", "admin", "operator", "viewer"],
  "workspace:update": ["owner", "admin"],
  "workspace:delete": ["owner"],
  "members:read": ["owner", "admin", "operator", "viewer"],
  "members:invite": ["owner", "admin"],
  "members:update": ["owner", "admin"],
  "members:remove": ["owner", "admin"],
  "monitors:read": ["owner", "admin", "operator", "viewer"],
  "monitors:create": ["owner", "admin", "operator"],
  "monitors:update": ["owner", "admin", "operator"],
  "monitors:delete": ["owner", "admin"],
  "monitors:check": ["owner", "admin", "operator"],
  "incidents:read": ["owner", "admin", "operator", "viewer"],
  "incidents:update": ["owner", "admin", "operator"],
  "incidents:delete": ["owner", "admin"],
  "maintenance:read": ["owner", "admin", "operator", "viewer"],
  "maintenance:manage": ["owner", "admin", "operator"],
  "channels:read": ["owner", "admin", "operator", "viewer"],
  "channels:manage": ["owner", "admin"],
  "status_pages:read": ["owner", "admin", "operator", "viewer"],
  "status_pages:manage": ["owner", "admin", "operator"],
  "reports:read": ["owner", "admin", "operator", "viewer"],
  "sla:manage": ["owner", "admin"],
  "audit:read": ["owner", "admin"],
  "api_keys:manage": ["owner", "admin"],
  "settings:read": ["owner", "admin", "operator", "viewer"],
} as const;

export type Permission = keyof typeof PERMISSIONS;

export function can(role: MemberRole | undefined | null, permission: Permission): boolean {
  if (!role) return false;
  return (PERMISSIONS[permission] as readonly string[]).includes(role);
}

export function isAtLeast(role: MemberRole, minimum: MemberRole): boolean {
  const order: Record<MemberRole, number> = { viewer: 0, operator: 1, admin: 2, owner: 3 };
  return order[role] >= order[minimum];
}
