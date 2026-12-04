import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { relations } from "drizzle-orm";

/* -------------------------------------------------------------------------- */
/* Enums                                                                      */
/* -------------------------------------------------------------------------- */

export const userStatusEnum = pgEnum("user_status", ["active", "suspended"]);
export const memberRoleEnum = pgEnum("member_role", ["owner", "admin", "operator", "viewer"]);
export const inviteStatusEnum = pgEnum("invite_status", ["pending", "accepted", "revoked", "expired"]);
export const monitorTypeEnum = pgEnum("monitor_type", [
  "http",
  "api",
  "ping",
  "tcp",
  "keyword",
  "dns",
  "ssl",
  "domain",
  "heartbeat",
]);
export const monitorStatusEnum = pgEnum("monitor_status", [
  "up",
  "down",
  "degraded",
  "paused",
  "unknown",
  "maintenance",
]);
export const checkStatusEnum = pgEnum("check_status", [
  "up",
  "down",
  "degraded",
  "maintenance",
  "unknown",
]);
export const checkKindEnum = pgEnum("check_kind", ["scheduled", "manual", "confirmation", "heartbeat"]);
export const errorTypeEnum = pgEnum("error_type", [
  "timeout",
  "dns",
  "connection",
  "http_status",
  "keyword_missing",
  "ssl",
  "domain",
  "heartbeat_missing",
  "ssrf_blocked",
  "invalid_config",
  "tls",
  "engine_error",
  "unknown",
]);
export const incidentStatusEnum = pgEnum("incident_status", ["open", "acknowledged", "resolved"]);
export const severityEnum = pgEnum("incident_severity", ["p1", "p2", "p3", "p4"]);
export const rootCauseEnum = pgEnum("root_cause", [
  "internal_system_issue",
  "external_service_provider",
  "network_issue",
  "dns_issue",
  "ssl_issue",
  "server_issue",
  "application_issue",
  "planned_maintenance",
  "monitoring_system_issue",
  "unknown",
]);
export const downtimeClassEnum = pgEnum("downtime_classification", [
  "internal",
  "external",
  "planned_maintenance",
  "unknown",
]);
export const incidentEventTypeEnum = pgEnum("incident_event_type", [
  "detected",
  "acknowledged",
  "assigned",
  "severity_changed",
  "root_cause_changed",
  "classification_changed",
  "note",
  "public_update",
  "recovered",
  "notification",
  "status_page",
]);
export const alertChannelTypeEnum = pgEnum("alert_channel_type", [
  "email",
  "telegram",
  "teams",
  "slack",
  "discord",
  "webhook",
  "inapp",
]);
export const notificationStatusEnum = pgEnum("notification_status", [
  "pending",
  "sent",
  "failed",
  "suppressed",
]);
export const notificationEventEnum = pgEnum("notification_event", [
  "monitor_down",
  "monitor_recovered",
  "high_response_time",
  "ssl_expiring",
  "domain_expiring",
  "heartbeat_missing",
  "incident_unresolved",
  "sla_breached",
  "test",
]);
export const maintenanceTypeEnum = pgEnum("maintenance_type", ["once", "recurring"]);
export const statusPageVisibilityEnum = pgEnum("status_page_visibility", ["public", "private"]);
export const slaPeriodEnum = pgEnum("sla_period", ["monthly", "quarterly", "yearly", "rolling_30d"]);
export const jobStatusEnum = pgEnum("job_status", ["queued", "running", "done", "failed", "cancelled"]);
export const actorTypeEnum = pgEnum("actor_type", ["user", "api_key", "system", "worker"]);

/* -------------------------------------------------------------------------- */
/* Identity and workspaces                                                    */
/* -------------------------------------------------------------------------- */

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    email: text("email").notNull(),
    emailVerified: timestamp("email_verified", { withTimezone: true, mode: "date" }),
    image: text("image"),
    passwordHash: text("password_hash").notNull(),
    timezone: text("timezone").notNull().default("UTC"),
    locale: text("locale").notNull().default("en"),
    status: userStatusEnum("status").notNull().default("active"),
    preferences: jsonb("preferences")
      .$type<{
        theme?: "light" | "dark" | "system";
        emailAlerts?: boolean;
        productUpdates?: boolean;
        weeklyDigest?: boolean;
      }>()
      .notNull()
      .default({}),
    failedLoginAttempts: integer("failed_login_attempts").notNull().default(0),
    lockedUntil: timestamp("locked_until", { withTimezone: true, mode: "date" }),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("users_email_uq").on(sql`lower(${t.email})`), index("users_status_idx").on(t.status)],
);

export const workspaces = pgTable(
  "workspaces",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    plan: text("plan").notNull().default("self_hosted"),
    timezone: text("timezone").notNull().default("UTC"),
    logoUrl: text("logo_url"),
    brandColor: text("brand_color").notNull().default("#16a34a"),
    settings: jsonb("settings")
      .$type<{
        allowPrivateTargets?: boolean;
        defaultAlertChannels?: string[];
        retentionDays?: number;
      }>()
      .notNull()
      .default({}),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("workspaces_slug_uq").on(t.slug)],
);

export const workspaceEmailSettings = pgTable("workspace_email_settings", {
  workspaceId: uuid("workspace_id")
    .primaryKey()
    .references(() => workspaces.id, { onDelete: "cascade" }),
  resendApiKey: text("resend_api_key"),
  resendFromEmail: text("resend_from_email"),
  resendKeyUpdatedAt: timestamp("resend_key_updated_at", { withTimezone: true, mode: "date" }),
  resendLastError: text("resend_last_error"),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

export const workspaceMembers = pgTable(
  "workspace_members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: memberRoleEnum("role").notNull().default("viewer"),
    invitedBy: uuid("invited_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("workspace_members_workspace_user_uq").on(t.workspaceId, t.userId),
    index("workspace_members_user_idx").on(t.userId),
  ],
);

export const workspaceInvites = pgTable(
  "workspace_invites",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    role: memberRoleEnum("role").notNull().default("viewer"),
    tokenHash: text("token_hash").notNull(),
    status: inviteStatusEnum("status").notNull().default("pending"),
    invitedBy: uuid("invited_by").references(() => users.id, { onDelete: "set null" }),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("workspace_invites_token_uq").on(t.tokenHash),
    index("workspace_invites_workspace_idx").on(t.workspaceId, t.status),
    index("workspace_invites_email_idx").on(sql`lower(${t.email})`),
  ],
);

/* -------------------------------------------------------------------------- */
/* Monitors                                                                   */
/* -------------------------------------------------------------------------- */

export const monitorGroups = pgTable(
  "monitor_groups",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    color: text("color").notNull().default("#6b7280"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("monitor_groups_workspace_name_uq").on(t.workspaceId, t.name)],
);

export const monitors = pgTable(
  "monitors",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    groupId: uuid("group_id").references(() => monitorGroups.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    type: monitorTypeEnum("type").notNull(),
    target: text("target").notNull(),
    method: text("method").notNull().default("GET"),
    intervalSeconds: integer("interval_seconds").notNull().default(60),
    timeoutMs: integer("timeout_ms").notNull().default(10000),
    expectedStatusCodes: integer("expected_status_codes")
      .array()
      .notNull()
      .default(sql`ARRAY[200]::integer[]`),
    requestHeaders: text("request_headers"),
    requestBody: text("request_body"),
    authType: text("auth_type").notNull().default("none"),
    authConfig: text("auth_config"),
    expectedKeyword: text("expected_keyword"),
    keywordCaseSensitive: boolean("keyword_case_sensitive").notNull().default(false),
    responseTimeThresholdMs: integer("response_time_threshold_ms"),
    failureThreshold: integer("failure_threshold").notNull().default(3),
    recoveryThreshold: integer("recovery_threshold").notNull().default(2),
    currentStatus: monitorStatusEnum("current_status").notNull().default("unknown"),
    statusChangedAt: timestamp("status_changed_at", { withTimezone: true, mode: "date" }).defaultNow(),
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true, mode: "date" }),
    nextCheckAt: timestamp("next_check_at", { withTimezone: true, mode: "date" }).defaultNow(),
    lastResponseTimeMs: integer("last_response_time_ms"),
    consecutiveFailures: integer("consecutive_failures").notNull().default(0),
    consecutiveSuccesses: integer("consecutive_successes").notNull().default(0),
    firstFailureAt: timestamp("first_failure_at", { withTimezone: true, mode: "date" }),
    lastFailureAt: timestamp("last_failure_at", { withTimezone: true, mode: "date" }),
    sslExpiresAt: timestamp("ssl_expires_at", { withTimezone: true, mode: "date" }),
    domainExpiresAt: timestamp("domain_expires_at", { withTimezone: true, mode: "date" }),
    heartbeatToken: text("heartbeat_token"),
    heartbeatIntervalSeconds: integer("heartbeat_interval_seconds").notNull().default(300),
    heartbeatGraceSeconds: integer("heartbeat_grace_seconds").notNull().default(60),
    lastHeartbeatAt: timestamp("last_heartbeat_at", { withTimezone: true, mode: "date" }),
    isPaused: boolean("is_paused").notNull().default(false),
    pausedAt: timestamp("paused_at", { withTimezone: true, mode: "date" }),
    description: text("description"),
    config: jsonb("config")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    alertState: jsonb("alert_state")
      .$type<{
        lastSslAlertAt?: string;
        lastDomainAlertAt?: string;
        lastHighResponseAlertAt?: string;
        lastHeartbeatAlertAt?: string;
      }>()
      .notNull()
      .default({}),
    agentId: text("agent_id").notNull().default("public"),
    allowPrivateTargets: boolean("allow_private_targets").notNull().default(false),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true, mode: "date" }),
  },
  (t) => [
    index("monitors_workspace_idx").on(t.workspaceId),
    index("monitors_due_idx").on(t.nextCheckAt).where(sql`${t.deletedAt} IS NULL AND ${t.isPaused} = false`),
    index("monitors_status_idx").on(t.workspaceId, t.currentStatus),
    index("monitors_group_idx").on(t.groupId),
    index("monitors_type_idx").on(t.workspaceId, t.type),
    index("monitors_last_checked_idx").on(t.lastCheckedAt),
    uniqueIndex("monitors_heartbeat_token_uq").on(t.heartbeatToken),
  ],
);

export const monitorTags = pgTable(
  "monitor_tags",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    monitorId: uuid("monitor_id")
      .notNull()
      .references(() => monitors.id, { onDelete: "cascade" }),
    tag: text("tag").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("monitor_tags_monitor_tag_uq").on(t.monitorId, t.tag), index("monitor_tags_tag_idx").on(t.tag)],
);

export const monitorChecks = pgTable(
  "monitor_checks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    monitorId: uuid("monitor_id")
      .notNull()
      .references(() => monitors.id, { onDelete: "cascade" }),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    status: checkStatusEnum("status").notNull(),
    checkKind: checkKindEnum("check_kind").notNull().default("scheduled"),
    responseTimeMs: integer("response_time_ms"),
    httpStatusCode: integer("http_status_code"),
    errorType: errorTypeEnum("error_type"),
    errorMessage: text("error_message"),
    location: text("location").notNull().default("public"),
    isEngineError: boolean("is_engine_error").notNull().default(false),
    engineDurationMs: integer("engine_duration_ms"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
    checkedAt: timestamp("checked_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    index("monitor_checks_monitor_checked_idx").on(t.monitorId, t.checkedAt.desc()),
    index("monitor_checks_workspace_checked_idx").on(t.workspaceId, t.checkedAt.desc()),
    index("monitor_checks_checked_at_idx").on(t.checkedAt),
    index("monitor_checks_status_idx").on(t.monitorId, t.status),
    index("monitor_checks_engine_error_idx").on(t.isEngineError),
  ],
);

export const monitorStatusHistory = pgTable(
  "monitor_status_history",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    monitorId: uuid("monitor_id")
      .notNull()
      .references(() => monitors.id, { onDelete: "cascade" }),
    status: monitorStatusEnum("status").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    endedAt: timestamp("ended_at", { withTimezone: true, mode: "date" }),
    reason: text("reason"),
    incidentId: uuid("incident_id"),
    isMaintenance: boolean("is_maintenance").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    index("status_history_monitor_started_idx").on(t.monitorId, t.startedAt.desc()),
    index("status_history_open_idx").on(t.monitorId).where(sql`${t.endedAt} IS NULL`),
  ],
);

/* -------------------------------------------------------------------------- */
/* Incidents                                                                  */
/* -------------------------------------------------------------------------- */

export const incidents = pgTable(
  "incidents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    number: serial("number").notNull(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    monitorId: uuid("monitor_id")
      .notNull()
      .references(() => monitors.id, { onDelete: "restrict" }),
    status: incidentStatusEnum("status").notNull().default("open"),
    severity: severityEnum("severity").notNull().default("p3"),
    title: text("title").notNull(),
    summary: text("summary"),
    startedAt: timestamp("started_at", { withTimezone: true, mode: "date" }).notNull(),
    detectedAt: timestamp("detected_at", { withTimezone: true, mode: "date" }).notNull(),
    acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true, mode: "date" }),
    acknowledgedBy: uuid("acknowledged_by").references(() => users.id, { onDelete: "set null" }),
    resolvedAt: timestamp("resolved_at", { withTimezone: true, mode: "date" }),
    resolvedBy: uuid("resolved_by").references(() => users.id, { onDelete: "set null" }),
    durationSeconds: integer("duration_seconds"),
    errorType: errorTypeEnum("error_type"),
    rootCause: rootCauseEnum("root_cause").notNull().default("unknown"),
    downtimeClassification: downtimeClassEnum("downtime_classification").notNull().default("unknown"),
    assignedTo: uuid("assigned_to").references(() => users.id, { onDelete: "set null" }),
    resolutionNotes: text("resolution_notes"),
    isMaintenance: boolean("is_maintenance").notNull().default(false),
    isPublic: boolean("is_public").notNull().default(true),
    notifiedAt: timestamp("notified_at", { withTimezone: true, mode: "date" }),
    lastNotifiedAt: timestamp("last_notified_at", { withTimezone: true, mode: "date" }),
    escalationLevel: integer("escalation_level").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    index("incidents_workspace_started_idx").on(t.workspaceId, t.startedAt.desc()),
    index("incidents_workspace_status_idx").on(t.workspaceId, t.status),
    index("incidents_monitor_started_idx").on(t.monitorId, t.startedAt.desc()),
    index("incidents_severity_idx").on(t.workspaceId, t.severity),
    uniqueIndex("incidents_number_uq").on(t.number),
    uniqueIndex("incidents_one_open_per_monitor_uq")
      .on(t.monitorId)
      .where(sql`${t.status} <> 'resolved'`),
  ],
);

export const incidentEvents = pgTable(
  "incident_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    incidentId: uuid("incident_id")
      .notNull()
      .references(() => incidents.id, { onDelete: "cascade" }),
    type: incidentEventTypeEnum("type").notNull(),
    message: text("message").notNull(),
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    actorLabel: text("actor_label"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
    isPublic: boolean("is_public").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [index("incident_events_incident_idx").on(t.incidentId, t.createdAt.desc())],
);

export const incidentNotes = pgTable(
  "incident_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    incidentId: uuid("incident_id")
      .notNull()
      .references(() => incidents.id, { onDelete: "cascade" }),
    authorId: uuid("author_id").references(() => users.id, { onDelete: "set null" }),
    body: text("body").notNull(),
    isInternal: boolean("is_internal").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [index("incident_notes_incident_idx").on(t.incidentId, t.createdAt.desc())],
);

/* -------------------------------------------------------------------------- */
/* Alerting                                                                   */
/* -------------------------------------------------------------------------- */

export const alertChannels = pgTable(
  "alert_channels",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    type: alertChannelTypeEnum("type").notNull(),
    config: text("config").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    verifiedAt: timestamp("verified_at", { withTimezone: true, mode: "date" }),
    lastTestAt: timestamp("last_test_at", { withTimezone: true, mode: "date" }),
    lastError: text("last_error"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [index("alert_channels_workspace_idx").on(t.workspaceId), index("alert_channels_type_idx").on(t.type)],
);

export const alertRules = pgTable(
  "alert_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    monitorId: uuid("monitor_id").references(() => monitors.id, { onDelete: "cascade" }),
    monitorGroupId: uuid("monitor_group_id").references(() => monitorGroups.id, { onDelete: "cascade" }),
    events: notificationEventEnum("events")
      .array()
      .notNull()
      .default(sql`ARRAY['monitor_down','monitor_recovered']::notification_event[]`),
    delaySeconds: integer("delay_seconds").notNull().default(0),
    repeatIntervalSeconds: integer("repeat_interval_seconds").notNull().default(0),
    escalationRules: jsonb("escalation_rules")
      .$type<Array<{ afterMinutes: number; channelIds: string[]; message?: string }>>()
      .notNull()
      .default([]),
    schedule: jsonb("schedule")
      .$type<{
        enabled: boolean;
        timezone: string;
        days: number[];
        start: string;
        end: string;
      }>()
      .notNull()
      .default({ enabled: false, timezone: "UTC", days: [0, 1, 2, 3, 4, 5, 6], start: "00:00", end: "23:59" }),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    index("alert_rules_workspace_idx").on(t.workspaceId),
    index("alert_rules_monitor_idx").on(t.monitorId),
    index("alert_rules_group_idx").on(t.monitorGroupId),
  ],
);

export const alertRuleChannels = pgTable(
  "alert_rule_channels",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ruleId: uuid("rule_id")
      .notNull()
      .references(() => alertRules.id, { onDelete: "cascade" }),
    channelId: uuid("channel_id")
      .notNull()
      .references(() => alertChannels.id, { onDelete: "cascade" }),
  },
  (t) => [uniqueIndex("alert_rule_channels_uq").on(t.ruleId, t.channelId)],
);

export const notificationLogs = pgTable(
  "notification_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    monitorId: uuid("monitor_id").references(() => monitors.id, { onDelete: "set null" }),
    incidentId: uuid("incident_id").references(() => incidents.id, { onDelete: "set null" }),
    channelId: uuid("channel_id").references(() => alertChannels.id, { onDelete: "set null" }),
    event: notificationEventEnum("event").notNull(),
    recipient: text("recipient"),
    status: notificationStatusEnum("status").notNull().default("pending"),
    attempt: integer("attempt").notNull().default(1),
    error: text("error"),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    dedupeKey: text("dedupe_key"),
    sentAt: timestamp("sent_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    index("notification_logs_workspace_created_idx").on(t.workspaceId, t.createdAt.desc()),
    index("notification_logs_incident_idx").on(t.incidentId),
    index("notification_logs_status_idx").on(t.status, t.createdAt),
    uniqueIndex("notification_logs_dedupe_uq").on(t.dedupeKey),
  ],
);

export const inAppNotifications = pgTable(
  "in_app_notifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    incidentId: uuid("incident_id").references(() => incidents.id, { onDelete: "cascade" }),
    monitorId: uuid("monitor_id").references(() => monitors.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    body: text("body").notNull(),
    level: text("level").notNull().default("info"),
    readAt: timestamp("read_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [index("inapp_workspace_created_idx").on(t.workspaceId, t.createdAt.desc()), index("inapp_user_read_idx").on(t.userId, t.readAt)],
);

/* -------------------------------------------------------------------------- */
/* Maintenance                                                                */
/* -------------------------------------------------------------------------- */

export const maintenanceWindows = pgTable(
  "maintenance_windows",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    type: maintenanceTypeEnum("type").notNull().default("once"),
    startsAt: timestamp("starts_at", { withTimezone: true, mode: "date" }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true, mode: "date" }).notNull(),
    timezone: text("timezone").notNull().default("UTC"),
    rrule: text("rrule"),
    suppressNotifications: boolean("suppress_notifications").notNull().default(true),
    isActive: boolean("is_active").notNull().default(true),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [index("maintenance_windows_workspace_idx").on(t.workspaceId, t.startsAt)],
);

export const maintenanceWindowMonitors = pgTable(
  "maintenance_window_monitors",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    maintenanceWindowId: uuid("maintenance_window_id")
      .notNull()
      .references(() => maintenanceWindows.id, { onDelete: "cascade" }),
    monitorId: uuid("monitor_id")
      .notNull()
      .references(() => monitors.id, { onDelete: "cascade" }),
  },
  (t) => [uniqueIndex("maintenance_window_monitors_uq").on(t.maintenanceWindowId, t.monitorId)],
);

/* -------------------------------------------------------------------------- */
/* Status pages                                                               */
/* -------------------------------------------------------------------------- */

export const statusPages = pgTable(
  "status_pages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    description: text("description"),
    visibility: statusPageVisibilityEnum("visibility").notNull().default("public"),
    isPublished: boolean("is_published").notNull().default(false),
    logoUrl: text("logo_url"),
    brandColor: text("brand_color").notNull().default("#16a34a"),
    customDomain: text("custom_domain"),
    passwordHash: text("password_hash"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("status_pages_slug_uq").on(t.slug),
    uniqueIndex("status_pages_custom_domain_uq").on(t.customDomain),
    index("status_pages_workspace_idx").on(t.workspaceId),
  ],
);

export const statusPageMonitors = pgTable(
  "status_page_monitors",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    statusPageId: uuid("status_page_id")
      .notNull()
      .references(() => statusPages.id, { onDelete: "cascade" }),
    monitorId: uuid("monitor_id")
      .notNull()
      .references(() => monitors.id, { onDelete: "cascade" }),
    displayName: text("display_name"),
    groupName: text("group_name"),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [uniqueIndex("status_page_monitors_uq").on(t.statusPageId, t.monitorId)],
);

export const statusPageIncidents = pgTable(
  "status_page_incidents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    statusPageId: uuid("status_page_id")
      .notNull()
      .references(() => statusPages.id, { onDelete: "cascade" }),
    incidentId: uuid("incident_id")
      .notNull()
      .references(() => incidents.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    body: text("body").notNull(),
    status: text("status").notNull().default("investigating"),
    isPublished: boolean("is_published").notNull().default(true),
    publishedAt: timestamp("published_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [index("status_page_incidents_page_idx").on(t.statusPageId, t.publishedAt.desc())],
);

/* -------------------------------------------------------------------------- */
/* SLA and aggregates                                                         */
/* -------------------------------------------------------------------------- */

export const slaPolicies = pgTable(
  "sla_policies",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    monitorId: uuid("monitor_id").references(() => monitors.id, { onDelete: "cascade" }),
    monitorGroupId: uuid("monitor_group_id").references(() => monitorGroups.id, { onDelete: "cascade" }),
    targetPercent: numeric("target_percent", { precision: 6, scale: 3 }).notNull().default("99.900"),
    period: slaPeriodEnum("period").notNull().default("monthly"),
    excludedClassifications: downtimeClassEnum("excluded_classifications")
      .array()
      .notNull()
      .default(sql`ARRAY['planned_maintenance']::downtime_classification[]`),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [index("sla_policies_workspace_idx").on(t.workspaceId), index("sla_policies_monitor_idx").on(t.monitorId)],
);

export const uptimeHourly = pgTable(
  "uptime_hourly",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    monitorId: uuid("monitor_id")
      .notNull()
      .references(() => monitors.id, { onDelete: "cascade" }),
    bucketStart: timestamp("bucket_start", { withTimezone: true, mode: "date" }).notNull(),
    totalChecks: integer("total_checks").notNull().default(0),
    upChecks: integer("up_checks").notNull().default(0),
    downChecks: integer("down_checks").notNull().default(0),
    degradedChecks: integer("degraded_checks").notNull().default(0),
    maintenanceChecks: integer("maintenance_checks").notNull().default(0),
    unknownChecks: integer("unknown_checks").notNull().default(0),
    avgResponseMs: integer("avg_response_ms"),
    p95ResponseMs: integer("p95_response_ms"),
    downtimeSeconds: integer("downtime_seconds").notNull().default(0),
    maintenanceSeconds: integer("maintenance_seconds").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("uptime_hourly_monitor_bucket_uq").on(t.monitorId, t.bucketStart)],
);

export const uptimeDaily = pgTable(
  "uptime_daily",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    monitorId: uuid("monitor_id")
      .notNull()
      .references(() => monitors.id, { onDelete: "cascade" }),
    bucketDate: timestamp("bucket_date", { withTimezone: true, mode: "date" }).notNull(),
    totalChecks: integer("total_checks").notNull().default(0),
    upChecks: integer("up_checks").notNull().default(0),
    downChecks: integer("down_checks").notNull().default(0),
    degradedChecks: integer("degraded_checks").notNull().default(0),
    maintenanceChecks: integer("maintenance_checks").notNull().default(0),
    avgResponseMs: integer("avg_response_ms"),
    p95ResponseMs: integer("p95_response_ms"),
    downtimeSeconds: integer("downtime_seconds").notNull().default(0),
    maintenanceSeconds: integer("maintenance_seconds").notNull().default(0),
    incidentCount: integer("incident_count").notNull().default(0),
    monitoredSeconds: integer("monitored_seconds").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uptime_daily_monitor_bucket_uq").on(t.monitorId, t.bucketDate),
    index("uptime_daily_bucket_idx").on(t.bucketDate),
  ],
);

/* -------------------------------------------------------------------------- */
/* Platform / operations                                                      */
/* -------------------------------------------------------------------------- */

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id").references(() => workspaces.id, { onDelete: "cascade" }),
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    actorType: actorTypeEnum("actor_type").notNull().default("system"),
    actorLabel: text("actor_label"),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id"),
    before: jsonb("before").$type<Record<string, unknown> | null>(),
    after: jsonb("after").$type<Record<string, unknown> | null>(),
    ip: text("ip"),
    userAgent: text("user_agent"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    index("audit_logs_workspace_created_idx").on(t.workspaceId, t.createdAt.desc()),
    index("audit_logs_entity_idx").on(t.entityType, t.entityId),
  ],
);

export const workerHeartbeats = pgTable(
  "worker_heartbeats",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workerId: text("worker_id").notNull(),
    kind: text("kind").notNull().default("worker"),
    status: text("status").notNull().default("healthy"),
    hostname: text("hostname"),
    version: text("version"),
    jobsProcessed: integer("jobs_processed").notNull().default(0),
    lastError: text("last_error"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
    startedAt: timestamp("started_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("worker_heartbeats_worker_uq").on(t.workerId), index("worker_heartbeats_last_seen_idx").on(t.lastSeenAt)],
);

export const jobs = pgTable(
  "jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    type: text("type").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    status: jobStatusEnum("status").notNull().default("queued"),
    priority: integer("priority").notNull().default(0),
    runAt: timestamp("run_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    lockedAt: timestamp("locked_at", { withTimezone: true, mode: "date" }),
    lockedBy: text("locked_by"),
    lockedUntil: timestamp("locked_until", { withTimezone: true, mode: "date" }),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(3),
    lastError: text("last_error"),
    dedupeKey: text("dedupe_key"),
    completedAt: timestamp("completed_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    index("jobs_claim_idx").on(t.status, t.runAt, t.priority.desc()),
    index("jobs_status_idx").on(t.status),
    index("jobs_locked_until_idx").on(t.lockedUntil),
    uniqueIndex("jobs_dedupe_uq").on(t.dedupeKey),
  ],
);

export const apiKeys = pgTable(
  "api_keys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    keyPrefix: text("key_prefix").notNull(),
    keyHash: text("key_hash").notNull(),
    scopes: text("scopes").array().notNull().default(sql`ARRAY['read']::text[]`),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true, mode: "date" }),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }),
    revokedAt: timestamp("revoked_at", { withTimezone: true, mode: "date" }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("api_keys_hash_uq").on(t.keyHash), index("api_keys_workspace_idx").on(t.workspaceId)],
);

export const rateLimits = pgTable(
  "rate_limits",
  {
    key: text("key").primaryKey(),
    windowStart: timestamp("window_start", { withTimezone: true, mode: "date" }).notNull(),
    count: integer("count").notNull().default(0),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (t) => [index("rate_limits_expires_idx").on(t.expiresAt)],
);

/* -------------------------------------------------------------------------- */
/* Relations                                                                  */
/* -------------------------------------------------------------------------- */

export const usersRelations = relations(users, ({ many }) => ({
  memberships: many(workspaceMembers),
  apiKeys: many(apiKeys),
}));

export const workspacesRelations = relations(workspaces, ({ many }) => ({
  members: many(workspaceMembers),
  monitors: many(monitors),
  incidents: many(incidents),
}));

export const workspaceMembersRelations = relations(workspaceMembers, ({ one }) => ({
  workspace: one(workspaces, { fields: [workspaceMembers.workspaceId], references: [workspaces.id] }),
  user: one(users, { fields: [workspaceMembers.userId], references: [users.id] }),
}));

export const monitorsRelations = relations(monitors, ({ one, many }) => ({
  workspace: one(workspaces, { fields: [monitors.workspaceId], references: [workspaces.id] }),
  group: one(monitorGroups, { fields: [monitors.groupId], references: [monitorGroups.id] }),
  tags: many(monitorTags),
  checks: many(monitorChecks),
  incidents: many(incidents),
}));

export const monitorChecksRelations = relations(monitorChecks, ({ one }) => ({
  monitor: one(monitors, { fields: [monitorChecks.monitorId], references: [monitors.id] }),
}));

export const incidentsRelations = relations(incidents, ({ one, many }) => ({
  workspace: one(workspaces, { fields: [incidents.workspaceId], references: [workspaces.id] }),
  monitor: one(monitors, { fields: [incidents.monitorId], references: [monitors.id] }),
  events: many(incidentEvents),
  notes: many(incidentNotes),
}));

export const alertRulesRelations = relations(alertRules, ({ many }) => ({
  channels: many(alertRuleChannels),
}));

/* -------------------------------------------------------------------------- */
/* Inferred types                                                             */
/* -------------------------------------------------------------------------- */

export type User = typeof users.$inferSelect;
export type Workspace = typeof workspaces.$inferSelect;
export type WorkspaceMember = typeof workspaceMembers.$inferSelect;
export type Monitor = typeof monitors.$inferSelect;
export type MonitorCheck = typeof monitorChecks.$inferSelect;
export type Incident = typeof incidents.$inferSelect;
export type AlertChannel = typeof alertChannels.$inferSelect;
export type AlertRule = typeof alertRules.$inferSelect;
export type MaintenanceWindow = typeof maintenanceWindows.$inferSelect;
export type StatusPage = typeof statusPages.$inferSelect;
export type SlaPolicy = typeof slaPolicies.$inferSelect;
export type MemberRole = (typeof memberRoleEnum.enumValues)[number];
export type MonitorType = (typeof monitorTypeEnum.enumValues)[number];
export type MonitorStatus = (typeof monitorStatusEnum.enumValues)[number];
export type IncidentStatus = (typeof incidentStatusEnum.enumValues)[number];
export type Severity = (typeof severityEnum.enumValues)[number];
export type RootCause = (typeof rootCauseEnum.enumValues)[number];
export type DowntimeClassification = (typeof downtimeClassEnum.enumValues)[number];
export type NotificationEvent = (typeof notificationEventEnum.enumValues)[number];
