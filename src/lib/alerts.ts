import { and, eq, isNull, ne, or, sql } from "drizzle-orm";
import nodemailer from "nodemailer";
import { formatInTimeZone } from "date-fns-tz";
import { getDb } from "@/db";
import {
  alertChannels,
  alertRuleChannels,
  alertRules,
  incidents,
  inAppNotifications,
  monitors,
  notificationLogs,
  workspaces,
  type AlertChannel,
  type AlertRule,
  type Incident,
  type Monitor,
  type NotificationEvent,
} from "@/db/schema";
import { decryptJson, encryptJson } from "@/lib/crypto";
import { getActiveMaintenanceForMonitor } from "@/lib/maintenance";
import { enqueueJob } from "@/lib/queue";
import { safeHttpRequest } from "@/lib/ssrf";
import { getEnv, smtpConfigured } from "@/lib/env";
import { getWorkspaceEmailConfig } from "@/lib/workspace-email";
import { formatDateTime, formatDuration } from "@/lib/utils";
import { APP_NAME } from "@/lib/constants";

type DispatchPayload = {
  incidentId?: string;
  monitorId?: string;
  event: NotificationEvent;
  deliver?: boolean;
  channelId?: string;
  ruleId?: string;
  deliveryTag?: string;
  message?: string;
};

type RuleChannel = { rule: AlertRule; channel: AlertChannel };

type AlertContext = {
  workspaceId: string;
  workspaceName: string;
  timezone: string;
  monitor: Monitor;
  incident: Incident | null;
  event: NotificationEvent;
  title: string;
  body: string;
  link: string | null;
};

const EVENT_TITLES: Record<NotificationEvent, string> = {
  monitor_down: "Monitor is down",
  monitor_recovered: "Monitor recovered",
  high_response_time: "High response time",
  ssl_expiring: "SSL certificate expiring",
  domain_expiring: "Domain expiring",
  heartbeat_missing: "Heartbeat missing",
  incident_unresolved: "Incident is still unresolved",
  sla_breached: "SLA threshold breached",
  test: "Test notification",
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function withinSchedule(schedule: AlertRule["schedule"], at = new Date()): boolean {
  if (!schedule?.enabled) return true;
  try {
    const day = Number(formatInTimeZone(at, schedule.timezone, "i")) % 7;
    if (!schedule.days.includes(day)) return false;
    const hhmm = formatInTimeZone(at, schedule.timezone, "HH:mm");
    if (schedule.start <= schedule.end) return hhmm >= schedule.start && hhmm <= schedule.end;
    return hhmm >= schedule.start || hhmm <= schedule.end;
  } catch {
    return true;
  }
}

async function buildContext(payload: DispatchPayload): Promise<AlertContext> {
  const db = getDb();
  let incident: Incident | null = null;
  let monitor: Monitor | null = null;

  if (payload.incidentId) {
    const [row] = await db
      .select({ incident: incidents, monitor: monitors, workspace: workspaces })
      .from(incidents)
      .innerJoin(monitors, eq(incidents.monitorId, monitors.id))
      .innerJoin(workspaces, eq(incidents.workspaceId, workspaces.id))
      .where(eq(incidents.id, payload.incidentId))
      .limit(1);
    if (!row) throw new Error("Incident not found for alert");
    incident = row.incident;
    monitor = row.monitor;
    const workspace = row.workspace;
    const duration = incident.resolvedAt
      ? Math.round((new Date(incident.resolvedAt).getTime() - new Date(incident.startedAt).getTime()) / 1000)
      : Math.round((Date.now() - new Date(incident.startedAt).getTime()) / 1000);
    const lines = [
      `Monitor: ${monitor.name}`,
      `Monitor type: ${monitor.type}`,
      `Target: ${monitor.target}`,
      `Incident: INC-${incident.number}`,
      `Severity: ${incident.severity.toUpperCase()}`,
      `Status: ${incident.status}`,
      `Started: ${formatDateTime(incident.startedAt, workspace.timezone)} (${workspace.timezone})`,
      `Detected: ${formatDateTime(incident.detectedAt, workspace.timezone)}`,
      `Duration: ${formatDuration(duration)}`,
    ];
    if (incident.errorType) lines.push(`Error type: ${incident.errorType}`);
    if (incident.summary) lines.push(`Details: ${incident.summary}`);
    if (incident.resolutionNotes) lines.push(`Resolution: ${incident.resolutionNotes}`);
    if (payload.message) lines.push(payload.message);
    return {
      workspaceId: workspace.id,
      workspaceName: workspace.name,
      timezone: workspace.timezone,
      monitor,
      incident,
      event: payload.event,
      title: `${EVENT_TITLES[payload.event]} · ${monitor.name}`,
      body: lines.join("\n"),
      link: `${getEnv().APP_URL}/incidents/${incident.id}`,
    };
  }

  if (!payload.monitorId) throw new Error("Alert payload requires incidentId or monitorId");
  const [row] = await db
    .select({ monitor: monitors, workspace: workspaces })
    .from(monitors)
    .innerJoin(workspaces, eq(monitors.workspaceId, workspaces.id))
    .where(eq(monitors.id, payload.monitorId))
    .limit(1);
  if (!row) throw new Error("Monitor not found for alert");
  monitor = row.monitor;
  const workspace = row.workspace;
  const lines = [`Monitor: ${monitor.name}`, `Target: ${monitor.target}`, `Status: ${monitor.currentStatus}`];
  if (payload.event === "high_response_time") {
    lines.push(`Response time: ${monitor.lastResponseTimeMs ?? "unknown"} ms`);
    lines.push(`Threshold: ${monitor.responseTimeThresholdMs ?? "unknown"} ms`);
  }
  if (payload.event === "ssl_expiring" && monitor.sslExpiresAt) {
    lines.push(`Certificate expires: ${formatDateTime(monitor.sslExpiresAt, workspace.timezone)}`);
  }
  if (payload.event === "domain_expiring" && monitor.domainExpiresAt) {
    lines.push(`Domain expires: ${formatDateTime(monitor.domainExpiresAt, workspace.timezone)}`);
  }
  if (payload.event === "test") lines.push("This is a test notification from PulseWatch.");
  if (payload.message) lines.push(payload.message);
  return {
    workspaceId: workspace.id,
    workspaceName: workspace.name,
    timezone: workspace.timezone,
    monitor,
    incident: null,
    event: payload.event,
    title: `${EVENT_TITLES[payload.event]} · ${monitor.name}`,
    body: lines.join("\n"),
    link: `${getEnv().APP_URL}/monitors/${monitor.id}`,
  };
}

async function matchingRules(monitor: Monitor, event?: NotificationEvent): Promise<RuleChannel[]> {
  const db = getDb();
  const conditions = [
    eq(alertRules.workspaceId, monitor.workspaceId),
    eq(alertRules.isActive, true),
    or(isNull(alertRules.monitorId), eq(alertRules.monitorId, monitor.id)),
    or(isNull(alertRules.monitorGroupId), eq(alertRules.monitorGroupId, monitor.groupId ?? "00000000-0000-0000-0000-000000000000")),
  ];
  if (event) {
    conditions.push(sql`${alertRules.events} @> ARRAY[${event}]::notification_event[]`);
  }
  const rows = await db
    .select({ rule: alertRules, channel: alertChannels })
    .from(alertRules)
    .innerJoin(alertRuleChannels, eq(alertRuleChannels.ruleId, alertRules.id))
    .innerJoin(alertChannels, eq(alertChannels.id, alertRuleChannels.channelId))
    .where(and(...conditions, eq(alertChannels.isActive, true)));
  return rows;
}

async function deliverOne(
  context: AlertContext,
  channel: AlertChannel,
  dedupeKey: string,
  deliveryTag?: string,
): Promise<"sent" | "failed" | "duplicate" | "suppressed"> {
  const db = getDb();
  const [log] = await db
    .insert(notificationLogs)
    .values({
      workspaceId: context.workspaceId,
      monitorId: context.monitor.id,
      incidentId: context.incident?.id ?? null,
      channelId: channel.id,
      event: context.event,
      status: "pending",
      payload: { title: context.title, deliveryTag: deliveryTag ?? null },
      dedupeKey,
    })
    .onConflictDoNothing({ target: notificationLogs.dedupeKey })
    .returning();
  if (!log) return "duplicate";

  try {
    const recipient = await sendToChannel(channel, context);
    await db
      .update(notificationLogs)
      .set({ status: "sent", sentAt: new Date(), recipient })
      .where(eq(notificationLogs.id, log.id));
    await db.update(alertChannels).set({ lastError: null }).where(eq(alertChannels.id, channel.id));
    return "sent";
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await db
      .update(notificationLogs)
      .set({ status: "failed", error: message.slice(0, 2000) })
      .where(eq(notificationLogs.id, log.id));
    await db.update(alertChannels).set({ lastError: message.slice(0, 2000) }).where(eq(alertChannels.id, channel.id));
    return "failed";
  }
}

async function sendToChannel(channel: AlertChannel, context: AlertContext): Promise<string> {
  const config = decryptJson<Record<string, unknown>>(channel.config);
  const text = `${context.title}\n\n${context.body}${context.link ? `\n\nView: ${context.link}` : ""}`;

  if (channel.type === "email") {
    const recipients = Array.isArray(config.recipients) ? (config.recipients as string[]) : [];
    if (recipients.length === 0) throw new Error("Email channel has no recipients");
    const prefix = typeof config.subjectPrefix === "string" ? `${config.subjectPrefix} ` : "";
    const workspaceEmail = await getWorkspaceEmailConfig(context.workspaceId);
    const html = `<div style="font-family:Inter,Arial,sans-serif;max-width:620px;margin:0 auto;color:#111827">
      <h2 style="font-size:18px;margin:0 0 16px">${escapeHtml(context.title)}</h2>
      <pre style="white-space:pre-wrap;font:13px/1.6 ui-monospace,SFMono-Regular,Menlo,monospace;background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:16px">${escapeHtml(context.body)}</pre>
      ${context.link ? `<p style="margin-top:20px"><a href="${escapeHtml(context.link)}" style="background:#111827;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none">View in ${APP_NAME}</a></p>` : ""}
      <p style="color:#6b7280;font-size:12px;margin-top:24px">Sent by ${APP_NAME} · ${escapeHtml(context.workspaceName)}</p>
    </div>`;
    const subject = `${prefix}[${context.event === "monitor_recovered" ? "RECOVERED" : "ALERT"}] ${context.title}`;
    const provider =
      config.provider === "resend" || config.provider === "smtp"
        ? config.provider
        : smtpConfigured()
          ? "smtp"
          : workspaceEmail.resendApiKey
            ? "resend"
            : "smtp";

    if (provider === "resend") {
      if (!workspaceEmail.resendApiKey) {
        throw new Error("Resend API key is not configured for this workspace. Add it in Settings → Email delivery.");
      }
      const from = typeof config.from === "string" && config.from.trim()
        ? config.from.trim()
        : workspaceEmail.resendFromEmail;
      if (!from) {
        throw new Error("Resend From address is not configured for this workspace. Add it in Settings → Email delivery.");
      }
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          authorization: `Bearer ${workspaceEmail.resendApiKey}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ from, to: recipients, subject, text, html }),
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) {
        let providerMessage = "";
        try {
          const payload = (await response.json()) as { message?: string; error?: string };
          providerMessage = payload.message ?? payload.error ?? "";
        } catch {
          // Non-JSON provider error; status is still useful.
        }
        throw new Error(
          `Resend returned HTTP ${response.status}${providerMessage ? `: ${providerMessage}` : ""}`,
        );
      }
      return recipients.join(", ");
    }

    if (!smtpConfigured()) {
      throw new Error("Neither a workspace Resend key nor SMTP is configured");
    }
    const transport = nodemailer.createTransport({
      host: getEnv().SMTP_HOST,
      port: getEnv().SMTP_PORT,
      secure: getEnv().SMTP_SECURE,
      auth: getEnv().SMTP_USER ? { user: getEnv().SMTP_USER, pass: getEnv().SMTP_PASSWORD } : undefined,
    });
    await transport.sendMail({
      from: typeof config.from === "string" && config.from.trim() ? config.from.trim() : getEnv().SMTP_FROM,
      to: recipients.join(", "),
      subject,
      text,
      html,
    });
    return recipients.join(", ");
  }

  if (channel.type === "inapp") {
    await getDb().insert(inAppNotifications).values({
      workspaceId: context.workspaceId,
      incidentId: context.incident?.id ?? null,
      monitorId: context.monitor.id,
      title: context.title,
      body: context.body,
      level: context.event === "monitor_recovered" ? "success" : "error",
    });
    return "in-app";
  }

  if (channel.type === "telegram") {
    const botToken = String(config.botToken ?? "");
    const chatId = String(config.chatId ?? "");
    if (!botToken || !chatId) throw new Error("Telegram bot token and chat ID are required");
    const response = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error(`Telegram returned HTTP ${response.status}`);
    return `chat:${chatId}`;
  }

  if (channel.type === "slack" || channel.type === "discord" || channel.type === "teams") {
    const url = String(config.webhookUrl ?? "");
    if (!url) throw new Error("Webhook URL is required");
    let payload: Record<string, unknown>;
    if (channel.type === "slack") payload = { text };
    else if (channel.type === "discord") payload = { content: text.slice(0, 1900) };
    else
      payload = {
        "@type": "MessageCard",
        "@context": "https://schema.org/extensions",
        summary: context.title,
        themeColor: context.event === "monitor_recovered" ? "16a34a" : "dc2626",
        sections: [{ activityTitle: context.title, text: context.body.replace(/\n/g, "  \n"), markdown: true }],
      };
    const response = await safeHttpRequest({
      url,
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      timeoutMs: 15000,
      maxBytes: 64 * 1024,
    });
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw new Error(`${channel.type} webhook returned HTTP ${response.statusCode}`);
    }
    return channel.type;
  }

  if (channel.type === "webhook") {
    const url = String(config.url ?? "");
    if (!url) throw new Error("Webhook URL is required");
    const headers: Record<string, string> = { "content-type": "application/json" };
    for (const [key, value] of Object.entries((config.headers as Record<string, string>) ?? {})) {
      if (!/^[a-z0-9-]+$/i.test(key)) continue;
      headers[key] = String(value);
    }
    const body = JSON.stringify({
      event: context.event,
      title: context.title,
      message: context.body,
      workspace: { id: context.workspaceId, name: context.workspaceName },
      monitor: {
        id: context.monitor.id,
        name: context.monitor.name,
        type: context.monitor.type,
        target: context.monitor.target,
        status: context.monitor.currentStatus,
      },
      incident: context.incident
        ? {
            id: context.incident.id,
            number: context.incident.number,
            status: context.incident.status,
            severity: context.incident.severity,
            startedAt: context.incident.startedAt,
            detectedAt: context.incident.detectedAt,
            resolvedAt: context.incident.resolvedAt,
          }
        : null,
      timestamp: new Date().toISOString(),
    });
    const secret = config.secret ? String(config.secret) : "";
    if (secret) {
      const { createHmac } = await import("node:crypto");
      headers["x-pulsewatch-signature"] = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
    }
    headers["x-pulsewatch-event"] = context.event;
    const response = await safeHttpRequest({
      url,
      method: "POST",
      headers,
      body,
      timeoutMs: 15000,
      maxBytes: 64 * 1024,
    });
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw new Error(`Webhook returned HTTP ${response.statusCode}`);
    }
    return url;
  }

  throw new Error(`Unsupported alert channel type: ${channel.type}`);
}

export async function dispatchAlert(payload: DispatchPayload): Promise<void> {
  const context = await buildContext(payload);
  const db = getDb();

  if (payload.deliver && payload.channelId) {
    if (
      context.incident &&
      (context.event === "monitor_down" || context.event === "heartbeat_missing") &&
      context.incident.status === "resolved"
    ) {
      // A delayed Down alert must not fire after the incident has already recovered.
      return;
    }
    const [channel] = await db.select().from(alertChannels).where(eq(alertChannels.id, payload.channelId)).limit(1);
    if (!channel || !channel.isActive) return;
    const tag = payload.deliveryTag ?? "initial";
    if (context.incident) {
      const maintenance = await getActiveMaintenanceForMonitor(context.monitor.workspaceId, context.monitor.id);
      if (maintenance?.suppressNotifications && ["monitor_down", "monitor_recovered", "heartbeat_missing"].includes(context.event)) {
        const key = `notify:${context.incident.id}:${context.event}:${channel.id}:${tag}`;
        await db
          .insert(notificationLogs)
          .values({
            workspaceId: context.workspaceId,
            monitorId: context.monitor.id,
            incidentId: context.incident.id,
            channelId: channel.id,
            event: context.event,
            status: "suppressed",
            error: "Suppressed by an active maintenance window",
            payload: { title: context.title },
            dedupeKey: key,
          })
          .onConflictDoNothing({ target: notificationLogs.dedupeKey });
        return;
      }
    }
    const dedupeKey = context.incident
      ? `notify:${context.incident.id}:${context.event}:${channel.id}:${tag}`
      : `notify:${context.monitor.id}:${context.event}:${channel.id}:${tag}`;
    await deliverOne(context, channel, dedupeKey, tag);
    return;
  }

  const rules = await matchingRules(context.monitor, context.event);
  for (const { rule, channel } of rules) {
    if (!withinSchedule(rule.schedule)) {
      const bucket = Math.floor(Date.now() / 3_600_000);
      await db
        .insert(notificationLogs)
        .values({
          workspaceId: context.workspaceId,
          monitorId: context.monitor.id,
          incidentId: context.incident?.id ?? null,
          channelId: channel.id,
          event: context.event,
          status: "suppressed",
          error: "Outside the configured notification schedule",
          payload: { title: context.title },
          dedupeKey: `notify:schedule:${context.incident?.id ?? context.monitor.id}:${context.event}:${channel.id}:${bucket}`,
        })
        .onConflictDoNothing({ target: notificationLogs.dedupeKey });
      continue;
    }

    if (rule.delaySeconds > 0 && ["monitor_down", "heartbeat_missing"].includes(context.event)) {
      const dedupeKey = `alertjob:${context.incident?.id ?? context.monitor.id}:${context.event}:${rule.id}:${channel.id}`;
      await enqueueJob({
        type: "alert.notify",
        payload: {
          incidentId: context.incident?.id,
          monitorId: context.monitor.id,
          event: context.event,
          deliver: true,
          channelId: channel.id,
          ruleId: rule.id,
          deliveryTag: "delayed",
        },
        runAt: new Date(Date.now() + rule.delaySeconds * 1000),
        dedupeKey,
      });
      continue;
    }

    const dedupeKey = context.incident
      ? `notify:${context.incident.id}:${context.event}:${channel.id}:initial`
      : `notify:${context.monitor.id}:${context.event}:${channel.id}:initial`;
    await deliverOne(context, channel, dedupeKey, "initial");
  }
}

export async function sendTestNotification(workspaceId: string, channelId: string): Promise<{ ok: boolean; error?: string }> {
  const db = getDb();
  const [channel] = await db
    .select()
    .from(alertChannels)
    .where(and(eq(alertChannels.id, channelId), eq(alertChannels.workspaceId, workspaceId)))
    .limit(1);
  if (!channel) return { ok: false, error: "Channel not found" };
  const [monitor] = await db.select().from(monitors).where(eq(monitors.workspaceId, workspaceId)).limit(1);
  const [workspace] = await db.select().from(workspaces).where(eq(workspaces.id, workspaceId)).limit(1);
  if (!workspace) return { ok: false, error: "Workspace not found" };
  if (channel.type === "inapp") {
    await db.insert(inAppNotifications).values({
      workspaceId,
      title: `Test notification · ${APP_NAME}`,
      body: "In-app notifications are working. This message was created by a channel test.",
      level: "info",
    });
    await db
      .update(alertChannels)
      .set({ lastTestAt: new Date(), verifiedAt: new Date(), lastError: null })
      .where(eq(alertChannels.id, channel.id));
    await db.insert(notificationLogs).values({
      workspaceId,
      channelId,
      event: "test",
      status: "sent",
      recipient: "in-app",
      payload: { test: true },
      sentAt: new Date(),
      dedupeKey: `test:${channelId}:${Date.now()}`,
    });
    return { ok: true };
  }
  const context: AlertContext = {
    workspaceId,
    workspaceName: workspace.name,
    timezone: workspace.timezone,
    monitor:
      monitor ??
      ({
        id: "00000000-0000-0000-0000-000000000000",
        name: "Test monitor",
        type: "http",
        target: "https://example.com",
        currentStatus: "up",
      } as Monitor),
    incident: null,
    event: "test",
    title: `Test notification · ${APP_NAME}`,
    body: `This is a test notification from ${APP_NAME}.\nIf you received it, the ${channel.type} channel is configured correctly.`,
    link: null,
  };
  try {
    const recipient = await sendToChannel(channel, context);
    await db
      .update(alertChannels)
      .set({ lastTestAt: new Date(), verifiedAt: new Date(), lastError: null })
      .where(eq(alertChannels.id, channel.id));
    await db.insert(notificationLogs).values({
      workspaceId,
      channelId,
      event: "test",
      status: "sent",
      recipient,
      payload: { test: true },
      sentAt: new Date(),
      dedupeKey: `test:${channelId}:${Date.now()}`,
    });
    return { ok: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await db.update(alertChannels).set({ lastError: message.slice(0, 2000), lastTestAt: new Date() }).where(eq(alertChannels.id, channel.id));
    await db.insert(notificationLogs).values({
      workspaceId,
      channelId,
      event: "test",
      status: "failed",
      error: message.slice(0, 2000),
      payload: { test: true },
      dedupeKey: `test:${channelId}:${Date.now()}`,
    });
    return { ok: false, error: message };
  }
}

/** Repeat notifications and escalation for incidents that remain open. */
export async function runIncidentReminders(): Promise<number> {
  const db = getDb();
  const open = await db
    .select({ incident: incidents, monitor: monitors })
    .from(incidents)
    .innerJoin(monitors, eq(incidents.monitorId, monitors.id))
    .where(and(ne(incidents.status, "resolved"), sql`${incidents.startedAt} < NOW() - INTERVAL '2 minutes'`))
    .limit(100);

  let dispatched = 0;
  for (const { incident, monitor } of open) {
    const ruleChannels = await matchingRules(monitor);
    if (ruleChannels.length === 0) continue;
    const now = Date.now();
    const ageMinutes = (now - new Date(incident.startedAt).getTime()) / 60_000;
    let highestLevel = incident.escalationLevel;
    let incidentDispatched = 0;
    const reference = incident.lastNotifiedAt ? new Date(incident.lastNotifiedAt).getTime() : new Date(incident.detectedAt).getTime();

    const grouped = new Map<string, { rule: AlertRule; channels: AlertChannel[] }>();
    for (const { rule, channel } of ruleChannels) {
      const entry = grouped.get(rule.id) ?? { rule, channels: [] };
      entry.channels.push(channel);
      grouped.set(rule.id, entry);
    }

    for (const { rule, channels } of grouped.values()) {
      const repeatDue = rule.repeatIntervalSeconds > 0 && now - reference >= rule.repeatIntervalSeconds * 1000;
      const repeatBucket = repeatDue ? Math.floor(now / (rule.repeatIntervalSeconds * 1000)) : 0;
      const escalatedChannels = new Set<string>();
      for (let index = 0; index < rule.escalationRules.length; index++) {
        const escalation = rule.escalationRules[index]!;
        if (ageMinutes >= escalation.afterMinutes && index + 1 > incident.escalationLevel) {
          for (const channelId of escalation.channelIds) escalatedChannels.add(`${index + 1}:${channelId}`);
          highestLevel = Math.max(highestLevel, index + 1);
        }
      }

      for (const channel of channels) {
        if (repeatDue) {
          await enqueueJob({
            type: "alert.notify",
            payload: {
              incidentId: incident.id,
              monitorId: monitor.id,
              event: "incident_unresolved",
              deliver: true,
              channelId: channel.id,
              ruleId: rule.id,
              deliveryTag: `repeat:${repeatBucket}`,
            },
            dedupeKey: `remind:${incident.id}:${rule.id}:${channel.id}:${repeatBucket}`,
          });
          incidentDispatched += 1;
        }
        for (const entry of escalatedChannels) {
          const [levelText, channelId] = entry.split(":") as [string, string];
          if (channelId !== channel.id) continue;
          const level = Number(levelText);
          await enqueueJob({
            type: "alert.notify",
            payload: {
              incidentId: incident.id,
              monitorId: monitor.id,
              event: "incident_unresolved",
              deliver: true,
              channelId: channel.id,
              ruleId: rule.id,
              deliveryTag: `escalation:${level}`,
            },
            dedupeKey: `escalation:${incident.id}:${rule.id}:${level}:${channel.id}`,
          });
          incidentDispatched += 1;
        }
      }
    }

    if (incidentDispatched > 0) {
      dispatched += incidentDispatched;
      await db
        .update(incidents)
        .set({ lastNotifiedAt: new Date(), escalationLevel: highestLevel, updatedAt: new Date() })
        .where(eq(incidents.id, incident.id));
    }
  }
  return dispatched;
}

export function encryptChannelConfig(config: Record<string, unknown>): string {
  return encryptJson(config);
}
