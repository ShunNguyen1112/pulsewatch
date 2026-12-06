import { z } from "zod";
import { MONITOR_INTERVALS, MONITOR_METHODS } from "@/lib/constants";

const headerSchema = z.record(
  z.string().min(1).max(200).regex(/^[^\r\n:]+$/, "Invalid header name"),
  z.string().max(4000).regex(/^[^\r\n]*$/, "Header values cannot contain line breaks"),
);

const emptyToUndefined = (value: unknown) => (value === "" || value === null ? undefined : value);

export const monitorInputSchema = z
  .object({
    name: z.string().trim().min(1, "Name is required").max(120),
    type: z.enum(["http", "api", "ping", "tcp", "keyword", "dns", "ssl", "domain", "heartbeat"]),
    target: z.string().trim().min(1, "Target is required").max(2048),
    method: z.enum(MONITOR_METHODS).default("GET"),
    intervalSeconds: z
      .number()
      .int()
      .refine((v) => (MONITOR_INTERVALS as readonly number[]).includes(v), "Unsupported interval"),
    timeoutMs: z.number().int().min(1000).max(120000).default(20000),
    expectedStatusCodes: z.array(z.number().int().min(100).max(599)).min(1).max(20).default([200]),
    headers: headerSchema.optional(),
    requestBody: z.string().max(100_000).optional().nullable(),
    auth: z
      .object({
        type: z.enum(["none", "basic", "bearer"]).default("none"),
        username: z.string().max(500).optional(),
        password: z.string().max(2000).optional(),
        token: z.string().max(4000).optional(),
      })
      .default({ type: "none" }),
    expectedKeyword: z.string().max(2000).optional().nullable(),
    keywordCaseSensitive: z.boolean().default(false),
    responseTimeThresholdMs: z.number().int().min(100).max(300000).optional().nullable(),
    failureThreshold: z.number().int().min(1).max(20).default(3),
    recoveryThreshold: z.number().int().min(1).max(20).default(2),
    description: z.string().max(2000).optional().nullable(),
    tags: z.array(z.string().trim().min(1).max(30)).max(20).default([]),
    groupId: z.preprocess(emptyToUndefined, z.string().uuid().optional().nullable()),
    agentId: z.string().trim().min(1).max(50).default("public"),
    allowPrivateTargets: z.boolean().default(false),
    config: z.record(z.string(), z.unknown()).default({}),
    heartbeatIntervalSeconds: z.number().int().min(30).max(86400).optional(),
    heartbeatGraceSeconds: z.number().int().min(5).max(86400).optional(),
  })
  .superRefine((value, ctx) => {
    const hostTypes = new Set(["ping", "tcp", "dns", "ssl", "domain"]);
    if (value.type === "heartbeat") {
      if (value.target.length > 120) {
        ctx.addIssue({ code: "custom", path: ["target"], message: "Heartbeat label is too long" });
      }
    } else if (value.type === "http" || value.type === "api" || value.type === "keyword") {
      let parsed: URL | null = null;
      try {
        parsed = new URL(value.target);
      } catch {
        ctx.addIssue({ code: "custom", path: ["target"], message: "Enter a valid absolute URL" });
      }
      if (parsed) {
        if (!["http:", "https:"].includes(parsed.protocol)) {
          ctx.addIssue({ code: "custom", path: ["target"], message: "Only HTTP and HTTPS URLs are supported" });
        }
        if (parsed.username || parsed.password) {
          ctx.addIssue({
            code: "custom",
            path: ["target"],
            message: "Do not put credentials in the URL. Use the authentication section.",
          });
        }
      }
      if (value.type !== "api" && !["GET", "HEAD"].includes(value.method)) {
        ctx.addIssue({ code: "custom", path: ["method"], message: "Use GET or HEAD for this monitor type" });
      }
    } else if (hostTypes.has(value.type)) {
      const invalid = /[\s/:?#@]/.test(value.target) || value.target.startsWith("-");
      if (invalid) {
        ctx.addIssue({
          code: "custom",
          path: ["target"],
          message: "Enter a bare hostname or IP address without a scheme, port or path",
        });
      }
      if (value.type === "domain" && (value.target.includes("*") || !value.target.includes("."))) {
        ctx.addIssue({ code: "custom", path: ["target"], message: "Enter a registrable domain name" });
      }
    }

    if (value.type === "keyword" && !value.expectedKeyword?.trim()) {
      ctx.addIssue({ code: "custom", path: ["expectedKeyword"], message: "Keyword is required for keyword monitors" });
    }
    if (value.auth.type === "basic" && (!value.auth.username || !value.auth.password)) {
      ctx.addIssue({ code: "custom", path: ["auth", "username"], message: "Basic auth requires username and password" });
    }
    if (value.auth.type === "bearer" && !value.auth.token) {
      ctx.addIssue({ code: "custom", path: ["auth", "token"], message: "Bearer auth requires a token" });
    }
    if (value.type === "tcp") {
      const port = Number(value.config.port ?? 80);
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        ctx.addIssue({ code: "custom", path: ["config", "port"], message: "Port must be between 1 and 65535" });
      }
    }
    if (value.type === "dns") {
      const recordType = String(value.config.recordType ?? "A");
      if (!["A", "AAAA", "CNAME", "MX", "TXT", "NS"].includes(recordType)) {
        ctx.addIssue({ code: "custom", path: ["config", "recordType"], message: "Unsupported DNS record type" });
      }
    }
    if (value.type === "ssl" || value.type === "domain") {
      const warnDays = Number(value.config.warnDays ?? 30);
      if (warnDays < 1 || warnDays > 365) {
        ctx.addIssue({ code: "custom", path: ["config", "warnDays"], message: "Warning window must be 1–365 days" });
      }
    }
  });

export type MonitorInput = z.infer<typeof monitorInputSchema>;

export const monitorUpdateSchema = monitorInputSchema;

export const checkQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
  status: z.enum(["up", "down", "degraded", "maintenance", "unknown"]).optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  format: z.enum(["json", "csv"]).default("json"),
});

export const incidentActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("acknowledge") }),
  z.object({ action: z.literal("assign"), userId: z.string().uuid().nullable() }),
  z.object({ action: z.literal("severity"), severity: z.enum(["p1", "p2", "p3", "p4"]) }),
  z.object({
    action: z.literal("root_cause"),
    rootCause: z.enum([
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
    ]),
    downtimeClassification: z.enum(["internal", "external", "planned_maintenance", "unknown"]),
  }),
  z.object({ action: z.literal("note"), body: z.string().trim().min(1).max(5000), isInternal: z.boolean().default(true) }),
  z.object({
    action: z.literal("resolve"),
    resolutionNotes: z.string().max(5000).optional(),
    rootCause: z
      .enum([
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
      ])
      .optional(),
    downtimeClassification: z.enum(["internal", "external", "planned_maintenance", "unknown"]).optional(),
  }),
  z.object({
    action: z.literal("public_update"),
    title: z.string().trim().min(1).max(160),
    body: z.string().trim().min(1).max(5000),
    status: z.enum(["investigating", "identified", "monitoring", "resolved"]),
    statusPageId: z.string().uuid().optional(),
  }),
]);

export const maintenanceInputSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    description: z.string().max(2000).optional().nullable(),
    type: z.enum(["once", "recurring"]).default("once"),
    startsAt: z.string().datetime({ offset: true }),
    endsAt: z.string().datetime({ offset: true }),
    timezone: z.string().min(1).max(64),
    rrule: z.string().max(500).optional().nullable(),
    monitorIds: z.array(z.string().uuid()).min(1, "Select at least one monitor"),
    suppressNotifications: z.boolean().default(true),
    isActive: z.boolean().default(true),
  })
  .superRefine((value, ctx) => {
    if (new Date(value.endsAt) <= new Date(value.startsAt)) {
      ctx.addIssue({ code: "custom", path: ["endsAt"], message: "End time must be after start time" });
    }
    if (value.type === "recurring" && !value.rrule) {
      ctx.addIssue({ code: "custom", path: ["rrule"], message: "Recurring maintenance requires an RRULE" });
    }
    if (value.type === "recurring" && value.rrule && !/^FREQ=(DAILY|WEEKLY)/i.test(value.rrule)) {
      ctx.addIssue({ code: "custom", path: ["rrule"], message: "Only DAILY and WEEKLY recurrences are supported" });
    }
  });

const channelConfigSchemas = {
  email: z.object({
    provider: z.enum(["resend", "smtp"]).default("smtp"),
    from: z.string().trim().min(3).max(320).optional(),
    recipients: z.array(z.string().email()).min(1).max(20),
    subjectPrefix: z.string().max(80).optional(),
  }),
  telegram: z.object({ botToken: z.string().min(10).max(300), chatId: z.string().min(1).max(100) }),
  teams: z.object({ webhookUrl: z.string().url() }),
  slack: z.object({ webhookUrl: z.string().url() }),
  discord: z.object({ webhookUrl: z.string().url() }),
  webhook: z.object({
    url: z.string().url(),
    secret: z.string().min(16).max(200).optional(),
    headers: z.record(z.string(), z.string()).optional(),
  }),
  inapp: z.object({}).default({}),
};

export const alertChannelInputSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    type: z.enum(["email", "telegram", "teams", "slack", "discord", "webhook", "inapp"]),
    config: z.record(z.string(), z.unknown()),
    isActive: z.boolean().default(true),
  })
  .superRefine((value, ctx) => {
    const schema = channelConfigSchemas[value.type];
    const result = schema.safeParse(value.config);
    if (!result.success) {
      for (const issue of result.error.issues) {
        ctx.addIssue({ code: "custom", path: ["config", ...issue.path], message: issue.message });
      }
    }
  });

export const alertRuleInputSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    monitorId: z.preprocess(emptyToUndefined, z.string().uuid().optional().nullable()),
    monitorGroupId: z.preprocess(emptyToUndefined, z.string().uuid().optional().nullable()),
    channelIds: z.array(z.string().uuid()).min(1, "Select at least one channel"),
    events: z
      .array(
        z.enum([
          "monitor_down",
          "monitor_recovered",
          "high_response_time",
          "ssl_expiring",
          "domain_expiring",
          "heartbeat_missing",
          "incident_unresolved",
          "sla_breached",
          "test",
        ]),
      )
      .min(1),
    delaySeconds: z.number().int().min(0).max(86400).default(0),
    repeatIntervalSeconds: z.number().int().min(0).max(86400).default(0),
    escalationRules: z
      .array(
        z.object({
          afterMinutes: z.number().int().min(1).max(10080),
          channelIds: z.array(z.string().uuid()).min(1),
          message: z.string().max(1000).optional(),
        }),
      )
      .max(10)
      .default([]),
    schedule: z
      .object({
        enabled: z.boolean().default(false),
        timezone: z.string().min(1).max(64).default("UTC"),
        days: z.array(z.number().int().min(0).max(6)).default([0, 1, 2, 3, 4, 5, 6]),
        start: z.string().regex(/^\d{2}:\d{2}$/).default("00:00"),
        end: z.string().regex(/^\d{2}:\d{2}$/).default("23:59"),
      })
      .default({ enabled: false, timezone: "UTC", days: [0, 1, 2, 3, 4, 5, 6], start: "00:00", end: "23:59" }),
    isActive: z.boolean().default(true),
  })
  .superRefine((value, ctx) => {
    if (!value.monitorId && !value.monitorGroupId && value.channelIds.length > 50) {
      ctx.addIssue({ code: "custom", path: ["channelIds"], message: "Too many channels" });
    }
  });

export const statusPageInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  slug: z
    .string()
    .trim()
    .min(3)
    .max(60)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use lowercase letters, numbers and hyphens"),
  description: z.string().max(1000).optional().nullable(),
  visibility: z.enum(["public", "private"]).default("public"),
  isPublished: z.boolean().default(false),
  logoUrl: z
    .string()
    .url()
    .refine((value) => /^https?:\/\//i.test(value), "Logo URL must use HTTP or HTTPS")
    .optional()
    .nullable()
    .or(z.literal("")),
  brandColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#16a34a"),
  customDomain: z
    .string()
    .max(253)
    .regex(/^(?=.{1,253}$)(?!-)[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i, "Enter a valid domain name")
    .optional()
    .nullable()
    .or(z.literal("")),
  password: z.string().min(8).max(200).optional().nullable().or(z.literal("")),
  monitors: z
    .array(
      z.object({
        monitorId: z.string().uuid(),
        displayName: z.string().max(120).optional().nullable(),
        groupName: z.string().max(120).optional().nullable(),
        sortOrder: z.number().int().default(0),
      }),
    )
    .default([]),
});

export const slaPolicyInputSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    monitorId: z.preprocess(emptyToUndefined, z.string().uuid().optional().nullable()),
    monitorGroupId: z.preprocess(emptyToUndefined, z.string().uuid().optional().nullable()),
    targetPercent: z.number().min(90).max(100),
    period: z.enum(["monthly", "quarterly", "yearly", "rolling_30d"]).default("monthly"),
    excludedClassifications: z
      .array(z.enum(["internal", "external", "planned_maintenance", "unknown"]))
      .default(["planned_maintenance"]),
    isActive: z.boolean().default(true),
  })
  .superRefine((value, ctx) => {
    if (!value.monitorId && !value.monitorGroupId) {
      ctx.addIssue({ code: "custom", path: ["monitorId"], message: "Choose a monitor or group" });
    }
  });

export const workspaceSettingsSchema = z.object({
  name: z.string().trim().min(1).max(120),
  timezone: z.string().min(1).max(64),
  logoUrl: z.string().url().optional().nullable().or(z.literal("")),
  brandColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  allowPrivateTargets: z.boolean().default(false),
  retentionDays: z.number().int().min(7).max(3650).default(90),
});

export const bulkMonitorTimeoutSchema = z.object({
  timeoutMs: z.number().int().min(1000).max(120000),
});

export const workspaceEmailSettingsSchema = z.object({
  resendApiKey: z
    .string()
    .trim()
    .max(200)
    .refine((value) => value === "" || /^re_[A-Za-z0-9_-]{10,}$/.test(value), "Resend API keys start with re_")
    .optional(),
  resendFromEmail: z.string().trim().max(320).optional(),
  clearApiKey: z.boolean().optional(),
});

export const profileSchema = z.object({
  name: z.string().trim().min(1).max(120),
  timezone: z.string().min(1).max(64),
  preferences: z
    .object({
      theme: z.enum(["light", "dark", "system"]).optional(),
      emailAlerts: z.boolean().optional(),
      productUpdates: z.boolean().optional(),
      weeklyDigest: z.boolean().optional(),
    })
    .default({}),
});

export const passwordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z
    .string()
    .min(10, "Use at least 10 characters")
    .max(200)
    .regex(/[a-z]/, "Add a lowercase letter")
    .regex(/[A-Z]/, "Add an uppercase letter")
    .regex(/[0-9]/, "Add a number"),
});

export const apiKeyInputSchema = z.object({
  name: z.string().trim().min(1).max(100),
  scopes: z.array(z.enum(["read", "write"])).min(1).default(["read"]),
  expiresAt: z.string().datetime({ offset: true }).optional().nullable(),
});

export const inviteInputSchema = z.object({
  email: z.string().email(),
  role: z.enum(["admin", "operator", "viewer"]).default("viewer"),
});

export const registerSchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.string().email().max(320),
  password: z
    .string()
    .min(10, "Use at least 10 characters")
    .max(200)
    .regex(/[a-z]/, "Add a lowercase letter")
    .regex(/[A-Z]/, "Add an uppercase letter")
    .regex(/[0-9]/, "Add a number"),
  workspaceName: z.string().trim().min(1).max(120).optional(),
  inviteToken: z.string().min(10).max(200).optional(),
});

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export const groupInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#6b7280"),
});

export const reportQuerySchema = z.object({
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
  period: z.enum(["24h", "7d", "30d", "90d", "month", "prev_month", "custom"]).default("30d"),
  monitorId: z.string().uuid().optional(),
  format: z.enum(["json", "csv", "xlsx", "pdf"]).default("json"),
});
