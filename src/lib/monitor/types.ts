export const CHECK_KINDS = ["scheduled", "manual", "confirmation", "heartbeat"] as const;
export type CheckKind = (typeof CHECK_KINDS)[number];
