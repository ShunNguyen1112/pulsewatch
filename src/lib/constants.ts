import type {
  DowntimeClassification,
  MemberRole,
  MonitorStatus,
  MonitorType,
  NotificationEvent,
  RootCause,
  Severity,
} from "@/db/schema";

export const APP_NAME = "PulseWatch";
export const APP_TAGLINE = "Uptime monitoring without the noise";

export const MONITOR_INTERVALS = [30, 60, 180, 300, 600, 900, 1800, 3600] as const;
export const MONITOR_METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"] as const;

export const MONITOR_TYPES: Record<MonitorType, { label: string; description: string; targetLabel: string }> = {
  http: { label: "HTTP/HTTPS", description: "Check a web page or endpoint", targetLabel: "URL" },
  api: { label: "API", description: "Validate an API request and response", targetLabel: "API endpoint" },
  ping: { label: "Ping", description: "ICMP reachability check", targetLabel: "Hostname or IP" },
  tcp: { label: "TCP Port", description: "Open a TCP connection to a port", targetLabel: "Hostname or IP" },
  keyword: { label: "Keyword", description: "Verify that response content contains a string", targetLabel: "URL" },
  dns: { label: "DNS", description: "Resolve a DNS record", targetLabel: "Hostname" },
  ssl: { label: "SSL Certificate", description: "Check TLS handshake and certificate expiry", targetLabel: "Hostname" },
  domain: { label: "Domain Expiration", description: "Check domain registration expiry via RDAP", targetLabel: "Domain" },
  heartbeat: { label: "Heartbeat / Cron", description: "Receive a heartbeat from a scheduled job", targetLabel: "Job label" },
};

export const STATUS_META: Record<
  MonitorStatus,
  { label: string; short: string; hex: string; className: string; dot: string }
> = {
  up: {
    label: "Operational",
    short: "Up",
    hex: "#16a34a",
    className: "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-400 dark:border-emerald-900",
    dot: "bg-emerald-500",
  },
  down: {
    label: "Down",
    short: "Down",
    hex: "#dc2626",
    className: "bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-400 dark:border-red-900",
    dot: "bg-red-500",
  },
  degraded: {
    label: "Degraded",
    short: "Degraded",
    hex: "#ea580c",
    className: "bg-orange-50 text-orange-700 border-orange-200 dark:bg-orange-950/40 dark:text-orange-400 dark:border-orange-900",
    dot: "bg-orange-500",
  },
  paused: {
    label: "Paused",
    short: "Paused",
    hex: "#6b7280",
    className: "bg-gray-100 text-gray-600 border-gray-200 dark:bg-gray-900 dark:text-gray-400 dark:border-gray-800",
    dot: "bg-gray-400",
  },
  unknown: {
    label: "Unknown",
    short: "Unknown",
    hex: "#9ca3af",
    className: "bg-gray-100 text-gray-600 border-gray-200 dark:bg-gray-900 dark:text-gray-400 dark:border-gray-800",
    dot: "bg-gray-400",
  },
  maintenance: {
    label: "Maintenance",
    short: "Maint.",
    hex: "#2563eb",
    className: "bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-400 dark:border-blue-900",
    dot: "bg-blue-500",
  },
};

export const INCIDENT_STATUS_META = {
  open: { label: "Open", className: "bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-400" },
  acknowledged: {
    label: "Acknowledged",
    className: "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-400",
  },
  resolved: {
    label: "Resolved",
    className: "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-400",
  },
} as const;

export const SEVERITY_META: Record<Severity, { label: string; className: string; description: string }> = {
  p1: { label: "P1 · Critical", className: "bg-red-600 text-white", description: "Widespread outage" },
  p2: { label: "P2 · High", className: "bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-300", description: "Major function impaired" },
  p3: { label: "P3 · Medium", className: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300", description: "Limited impact" },
  p4: { label: "P4 · Low", className: "bg-gray-100 text-gray-700 dark:bg-gray-900 dark:text-gray-300", description: "Minor or informational" },
};

export const ROOT_CAUSES: Record<RootCause, string> = {
  internal_system_issue: "Internal System Issue",
  external_service_provider: "External Service Provider",
  network_issue: "Network Issue",
  dns_issue: "DNS Issue",
  ssl_issue: "SSL Issue",
  server_issue: "Server Issue",
  application_issue: "Application Issue",
  planned_maintenance: "Planned Maintenance",
  monitoring_system_issue: "Monitoring System Issue",
  unknown: "Unknown",
};

export const DOWNTIME_CLASSES: Record<DowntimeClassification, string> = {
  internal: "Internal Downtime",
  external: "External Downtime",
  planned_maintenance: "Planned Maintenance",
  unknown: "Unknown Downtime",
};

export const NOTIFICATION_EVENTS: Record<NotificationEvent, string> = {
  monitor_down: "Monitor Down",
  monitor_recovered: "Monitor Recovered",
  high_response_time: "High Response Time",
  ssl_expiring: "SSL Cert. Expiring",
  domain_expiring: "Domain Expiring",
  heartbeat_missing: "Heartbeat Missing",
  incident_unresolved: "Incident Not Resolved",
  sla_breached: "SLA Threshold Breached",
  test: "Test Notification",
};

export const ROLE_LABELS: Record<MemberRole, string> = {
  owner: "Owner",
  admin: "Admin",
  operator: "Operator",
  viewer: "Viewer",
};

export const ROLE_DESCRIPTIONS: Record<MemberRole, string> = {
  owner: "Full access, billing and workspace ownership",
  admin: "Manage monitors, members, channels and settings",
  operator: "Manage monitors, incidents and maintenance",
  viewer: "Read-only access to monitoring data",
};

export const ALERT_CHANNEL_META = {
  email: { label: "Email", description: "SMTP delivery to one or more recipients" },
  telegram: { label: "Telegram", description: "Send messages through a Telegram bot" },
  teams: { label: "Microsoft Teams", description: "Post to a Teams incoming webhook" },
  slack: { label: "Slack", description: "Post to a Slack incoming webhook" },
  discord: { label: "Discord", description: "Post to a Discord webhook" },
  webhook: { label: "Webhook", description: "Signed JSON POST to your endpoint" },
  inapp: { label: "In-app", description: "Notification bell inside PulseWatch" },
} as const;

export const TIMEZONES = [
  "UTC",
  "Asia/Ho_Chi_Minh",
  "Asia/Bangkok",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Asia/Kolkata",
  "Australia/Sydney",
  "Europe/London",
  "Europe/Berlin",
  "Europe/Paris",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "America/Sao_Paulo",
] as const;

export const DEFAULT_WORKSPACE_TIMEZONE = "UTC";

export const RETENTION_OPTIONS = [30, 60, 90, 180, 365] as const;
