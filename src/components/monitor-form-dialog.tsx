"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Check, Copy, ExternalLink, Loader2, Plus, X } from "lucide-react";
import { apiFetch, errorMessage, useApi } from "@/lib/client";
import { MONITOR_INTERVALS, MONITOR_METHODS, MONITOR_TYPES } from "@/lib/constants";
import type { MonitorType } from "@/db/schema";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Spinner } from "@/components/ui/shared";

type Group = { id: string; name: string; color: string };

export type MonitorDto = {
  id: string;
  name: string;
  type: MonitorType;
  target: string;
  method: string;
  intervalSeconds: number;
  timeoutMs: number;
  expectedStatusCodes: number[];
  headers: Record<string, string> | null;
  requestBody: string | null;
  authType: string;
  auth: Record<string, unknown> | null;
  expectedKeyword: string | null;
  keywordCaseSensitive: boolean;
  responseTimeThresholdMs: number | null;
  failureThreshold: number;
  recoveryThreshold: number;
  description: string | null;
  tags: string[];
  groupId: string | null;
  groupName: string | null;
  agentId: string;
  allowPrivateTargets: boolean;
  config: Record<string, unknown>;
  heartbeatToken: string | null;
  heartbeatIntervalSeconds: number;
  heartbeatGraceSeconds: number;
  currentStatus: string;
  isPaused: boolean;
  lastCheckedAt: string | null;
  nextCheckAt: string | null;
  lastResponseTimeMs: number | null;
  sslExpiresAt?: string | null;
  domainExpiresAt?: string | null;
};

type Channel = { id: string; name: string; type: string; isActive: boolean };
type Rule = {
  id: string;
  name: string;
  monitorId: string | null;
  channelIds: string[];
  events: string[];
  delaySeconds: number;
  repeatIntervalSeconds: number;
  escalationRules: Array<{ afterMinutes: number; channelIds: string[]; message?: string }>;
  schedule: { enabled: boolean; timezone: string; days: number[]; start: string; end: string };
  isActive: boolean;
};

type FormState = {
  name: string;
  type: MonitorType;
  target: string;
  groupId: string;
  tags: string;
  description: string;
  intervalSeconds: string;
  timeoutMs: string;
  method: string;
  expectedStatusCodes: string;
  headersText: string;
  requestBody: string;
  authType: "none" | "basic" | "bearer";
  authUsername: string;
  authPassword: string;
  authToken: string;
  expectedKeyword: string;
  keywordCaseSensitive: boolean;
  responseTimeThresholdMs: string;
  failureThreshold: string;
  recoveryThreshold: string;
  allowPrivateTargets: boolean;
  verifyTls: boolean;
  port: string;
  dnsRecordType: string;
  dnsExpectedValue: string;
  warnDays: string;
  heartbeatIntervalSeconds: string;
  heartbeatGraceSeconds: string;
};

const DEFAULT_STATE: FormState = {
  name: "",
  type: "http",
  target: "",
  groupId: "",
  tags: "",
  description: "",
  intervalSeconds: "60",
  timeoutMs: "10000",
  method: "GET",
  expectedStatusCodes: "200",
  headersText: "",
  requestBody: "",
  authType: "none",
  authUsername: "",
  authPassword: "",
  authToken: "",
  expectedKeyword: "",
  keywordCaseSensitive: false,
  responseTimeThresholdMs: "",
  failureThreshold: "3",
  recoveryThreshold: "2",
  allowPrivateTargets: false,
  verifyTls: true,
  port: "",
  dnsRecordType: "A",
  dnsExpectedValue: "",
  warnDays: "30",
  heartbeatIntervalSeconds: "300",
  heartbeatGraceSeconds: "60",
};

function stateFromMonitor(monitor?: MonitorDto | null): FormState {
  if (!monitor) return { ...DEFAULT_STATE };
  const auth = (monitor.auth ?? {}) as Record<string, string>;
  const redactedHeaders = Boolean(monitor.headers?.["x-redacted"]);
  return {
    name: monitor.name,
    type: monitor.type,
    target: monitor.target,
    groupId: monitor.groupId ?? "",
    tags: monitor.tags.join(", "),
    description: monitor.description ?? "",
    intervalSeconds: String(monitor.intervalSeconds),
    timeoutMs: String(monitor.timeoutMs),
    method: monitor.method,
    expectedStatusCodes: monitor.expectedStatusCodes.join(", "),
    headersText: redactedHeaders ? "" : monitor.headers ? JSON.stringify(monitor.headers, null, 2) : "",
    requestBody: monitor.requestBody ?? "",
    authType: monitor.authType as FormState["authType"],
    authUsername: auth.username ?? "",
    authPassword: auth.password ?? "",
    authToken: auth.token ?? "",
    expectedKeyword: monitor.expectedKeyword ?? "",
    keywordCaseSensitive: monitor.keywordCaseSensitive,
    responseTimeThresholdMs: monitor.responseTimeThresholdMs ? String(monitor.responseTimeThresholdMs) : "",
    failureThreshold: String(monitor.failureThreshold),
    recoveryThreshold: String(monitor.recoveryThreshold),
    allowPrivateTargets: monitor.allowPrivateTargets,
    verifyTls: monitor.config?.verifyTls !== false,
    port: monitor.config?.port ? String(monitor.config.port) : "",
    dnsRecordType: String(monitor.config?.recordType ?? "A"),
    dnsExpectedValue: String(monitor.config?.expectedValue ?? ""),
    warnDays: String(monitor.config?.warnDays ?? 30),
    heartbeatIntervalSeconds: String(monitor.heartbeatIntervalSeconds ?? 300),
    heartbeatGraceSeconds: String(monitor.heartbeatGraceSeconds ?? 60),
  };
}

export function MonitorFormDialog({
  open,
  onOpenChange,
  monitor,
  groups,
  onSaved,
  canManageAlerts = true,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  monitor?: MonitorDto | null;
  groups: Group[];
  onSaved: () => void;
  canManageAlerts?: boolean;
}) {
  const [form, setForm] = useState<FormState>(() => stateFromMonitor(monitor));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [selectedChannels, setSelectedChannels] = useState<string[]>([]);
  const [channelsInitialized, setChannelsInitialized] = useState(false);

  const { data: channelData } = useApi<{ channels: Channel[] }>(open && canManageAlerts ? "/api/alert-channels" : null);
  const { data: ruleData } = useApi<{ rules: Rule[] }>(open && canManageAlerts ? "/api/alert-rules" : null);
  const channels = channelData?.channels ?? [];
  const monitorRule = useMemo(
    () => ruleData?.rules.find((rule) => rule.monitorId === monitor?.id) ?? null,
    [ruleData, monitor?.id],
  );

  useEffect(() => {
    if (!open) return;
    setForm(stateFromMonitor(monitor));
    setError(null);
    setFieldErrors({});
    setChannelsInitialized(false);
  }, [open, monitor]);

  useEffect(() => {
    if (!open || channelsInitialized || !monitor) return;
    if (ruleData) {
      setSelectedChannels(monitorRule?.channelIds ?? []);
      setChannelsInitialized(true);
    }
  }, [open, channelsInitialized, monitor, monitorRule, ruleData]);

  useEffect(() => {
    if (!open || !monitor) setSelectedChannels([]);
    if (!open) setChannelsInitialized(false);
  }, [open, monitor]);

  function update<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function toggleChannel(id: string) {
    setSelectedChannels((current) => (current.includes(id) ? current.filter((c) => c !== id) : [...current, id]));
  }

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setFieldErrors({});
    try {
      let headers: Record<string, string> | undefined;
      if (form.headersText.trim()) {
        try {
          const parsed = JSON.parse(form.headersText) as unknown;
          if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            throw new Error("Headers must be a JSON object");
          }
          headers = Object.fromEntries(
            Object.entries(parsed as Record<string, unknown>).map(([key, value]) => [key, String(value)]),
          );
        } catch {
          setFieldErrors({ headersText: "Enter a valid JSON object, for example {\"Authorization\":\"Bearer …\"}" });
          throw new Error("Invalid request headers");
        }
      }
      const codes = form.expectedStatusCodes
        .split(",")
        .map((code) => Number(code.trim()))
        .filter((code) => Number.isInteger(code) && code >= 100 && code <= 599);
      if (codes.length === 0) {
        setFieldErrors({ expectedStatusCodes: "Enter at least one valid HTTP status code" });
        throw new Error("Invalid expected status codes");
      }
      const config: Record<string, unknown> = {};
      if (["http", "api", "keyword"].includes(form.type) && !form.verifyTls) config.verifyTls = false;
      if (form.type === "tcp") config.port = Number(form.port || 80);
      if (form.type === "dns") {
        config.recordType = form.dnsRecordType;
        config.expectedValue = form.dnsExpectedValue;
      }
      if (form.type === "ssl") {
        config.port = Number(form.port || 443);
        config.warnDays = Number(form.warnDays || 30);
      }
      if (form.type === "domain") config.warnDays = Number(form.warnDays || 30);

      const payload = {
        name: form.name,
        type: form.type,
        target: form.target,
        method: form.method,
        intervalSeconds: Number(form.intervalSeconds),
        timeoutMs: Number(form.timeoutMs),
        expectedStatusCodes: codes,
        headers,
        requestBody: form.requestBody || null,
        auth: {
          type: form.authType,
          username: form.authUsername || undefined,
          password: form.authPassword || undefined,
          token: form.authToken || undefined,
        },
        expectedKeyword: form.expectedKeyword || null,
        keywordCaseSensitive: form.keywordCaseSensitive,
        responseTimeThresholdMs: form.responseTimeThresholdMs ? Number(form.responseTimeThresholdMs) : null,
        failureThreshold: Number(form.failureThreshold),
        recoveryThreshold: Number(form.recoveryThreshold),
        description: form.description || null,
        tags: form.tags.split(",").map((tag) => tag.trim()).filter(Boolean),
        groupId: form.groupId || null,
        agentId: "public",
        allowPrivateTargets: form.allowPrivateTargets,
        config,
        heartbeatIntervalSeconds: Number(form.heartbeatIntervalSeconds),
        heartbeatGraceSeconds: Number(form.heartbeatGraceSeconds),
      };

      const response = monitor
        ? await apiFetch<{ monitor: MonitorDto }>(`/api/monitors/${monitor.id}`, { method: "PATCH", json: payload })
        : await apiFetch<{ monitor: MonitorDto }>("/api/monitors", { method: "POST", json: payload });
      const saved = response.monitor;

      if (channels.length > 0) {
        try {
          if (selectedChannels.length > 0) {
            const rulePayload = {
              name: monitorRule?.name ?? `Monitor alerts · ${saved.name}`,
              monitorId: saved.id,
              monitorGroupId: null,
              channelIds: selectedChannels,
              events: monitorRule?.events?.length
                ? monitorRule.events
                : ["monitor_down", "monitor_recovered", "high_response_time", "ssl_expiring", "domain_expiring", "heartbeat_missing"],
              delaySeconds: monitorRule?.delaySeconds ?? 0,
              repeatIntervalSeconds: monitorRule?.repeatIntervalSeconds ?? 0,
              escalationRules: monitorRule?.escalationRules ?? [],
              schedule:
                monitorRule?.schedule ??
                { enabled: false, timezone: "UTC", days: [0, 1, 2, 3, 4, 5, 6], start: "00:00", end: "23:59" },
              isActive: true,
            };
            if (monitorRule) await apiFetch(`/api/alert-rules/${monitorRule.id}`, { method: "PATCH", json: rulePayload });
            else await apiFetch("/api/alert-rules", { method: "POST", json: rulePayload });
          } else if (monitorRule?.isActive) {
            await apiFetch(`/api/alert-rules/${monitorRule.id}`, {
              method: "PATCH",
              json: {
                name: monitorRule.name,
                monitorId: monitorRule.monitorId,
                monitorGroupId: null,
                channelIds: monitorRule.channelIds,
                events: monitorRule.events,
                delaySeconds: monitorRule.delaySeconds,
                repeatIntervalSeconds: monitorRule.repeatIntervalSeconds,
                escalationRules: monitorRule.escalationRules,
                schedule: monitorRule.schedule,
                isActive: false,
              },
            });
          }
        } catch (ruleError) {
          toast.warning(`Monitor saved, but alert routing failed: ${errorMessage(ruleError)}`);
        }
      }

      toast.success(monitor ? "Monitor updated" : "Monitor created");
      onOpenChange(false);
      onSaved();
      if (saved.type === "heartbeat" && saved.heartbeatToken && !monitor) {
        navigator.clipboard?.writeText(`${window.location.origin}/api/heartbeat/${saved.heartbeatToken}`).catch(() => undefined);
        toast.info("Heartbeat URL copied to clipboard");
      }
    } catch (err) {
      setError(errorMessage(err));
      const details = (err as { details?: Array<{ path?: string; message?: string }> })?.details;
      if (Array.isArray(details)) {
        setFieldErrors(
          Object.fromEntries(details.map((d) => [String(d.path ?? ""), d.message ?? "Invalid value"])),
        );
      }
    } finally {
      setSaving(false);
    }
  }

  const isHttp = ["http", "api", "keyword"].includes(form.type);
  const heartbeatUrl =
    monitor?.type === "heartbeat" && monitor.heartbeatToken
      ? `${typeof window !== "undefined" ? window.location.origin : ""}/api/heartbeat/${monitor.heartbeatToken}`
      : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] max-w-3xl overflow-y-auto p-0">
        <form onSubmit={onSubmit}>
          <div className="border-b px-6 py-5">
            <DialogHeader>
              <DialogTitle>{monitor ? "Edit monitor" : "New monitor"}</DialogTitle>
              <DialogDescription>
                Configure what to check and how failures should be interpreted. Checks begin immediately after saving.
              </DialogDescription>
            </DialogHeader>
          </div>

          <div className="space-y-7 px-6 py-5">
            <section className="space-y-4">
              <div>
                <Label>Monitor type</Label>
                <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {(Object.keys(MONITOR_TYPES) as MonitorType[]).map((type) => (
                    <button
                      key={type}
                      type="button"
                      onClick={() => update("type", type)}
                      className={cn(
                        "rounded-md border p-2.5 text-left transition-colors",
                        form.type === type
                          ? "border-primary/60 bg-primary/5 ring-1 ring-primary/20"
                          : "hover:border-foreground/20 hover:bg-muted/30",
                      )}
                    >
                      <span className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium">{MONITOR_TYPES[type].label}</span>
                        {form.type === type && <Check className="h-3.5 w-3.5 text-primary" />}
                      </span>
                      <span className="mt-0.5 block text-[10px] leading-4 text-muted-foreground">
                        {MONITOR_TYPES[type].description}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Name" error={fieldErrors.name}>
                  <Input
                    value={form.name}
                    onChange={(e) => update("name", e.target.value)}
                    placeholder="Production API"
                    required
                    maxLength={120}
                  />
                </Field>
                <Field label={MONITOR_TYPES[form.type].targetLabel} error={fieldErrors.target}>
                  <Input
                    value={form.target}
                    onChange={(e) => update("target", e.target.value)}
                    placeholder={
                      form.type === "heartbeat"
                        ? "nightly-backup"
                        : form.type === "domain"
                          ? "example.com"
                          : form.type === "tcp" || form.type === "ssl"
                            ? "example.com"
                            : form.type === "ping" || form.type === "dns"
                              ? "example.com"
                              : "https://api.example.com/health"
                    }
                    required
                  />
                  {form.type === "heartbeat" && (
                    <p className="text-[11px] text-muted-foreground">
                      A label for the scheduled job. PulseWatch generates a unique heartbeat URL.
                    </p>
                  )}
                </Field>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Group" hint="Optional. Used for filtering and group alerts.">
                  <Select value={form.groupId || "none"} onValueChange={(value) => update("groupId", value === "none" ? "" : value)}>
                    <SelectTrigger>
                      <SelectValue placeholder="No group" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">No group</SelectItem>
                      {groups.map((group) => (
                        <SelectItem key={group.id} value={group.id}>{group.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                <Field label="Tags" hint="Comma-separated, e.g. production, payments" error={fieldErrors.tags}>
                  <Input value={form.tags} onChange={(e) => update("tags", e.target.value)} placeholder="production, critical" />
                </Field>
              </div>
            </section>

            <section className="space-y-4">
              <h3 className="text-sm font-semibold">Check configuration</h3>
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="Interval">
                  <Select value={form.intervalSeconds} onValueChange={(value) => update("intervalSeconds", value)}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {MONITOR_INTERVALS.map((seconds) => (
                        <SelectItem key={seconds} value={String(seconds)}>
                          {seconds < 60 ? `${seconds} seconds` : seconds < 3600 ? `${seconds / 60} minute${seconds > 60 ? "s" : ""}` : "60 minutes"}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                <Field label="Timeout (ms)" error={fieldErrors.timeoutMs}>
                  <Input
                    type="number"
                    min={1000}
                    max={120000}
                    step={500}
                    value={form.timeoutMs}
                    onChange={(e) => update("timeoutMs", e.target.value)}
                  />
                </Field>
                <Field label="Slow threshold (ms)" hint="Optional. Longer responses become Degraded.">
                  <Input
                    type="number"
                    min={100}
                    placeholder="e.g. 1500"
                    value={form.responseTimeThresholdMs}
                    onChange={(e) => update("responseTimeThresholdMs", e.target.value)}
                  />
                </Field>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Failure threshold" hint="Consecutive failed checks before opening an incident.">
                  <Input
                    type="number"
                    min={1}
                    max={20}
                    value={form.failureThreshold}
                    onChange={(e) => update("failureThreshold", e.target.value)}
                  />
                </Field>
                <Field label="Recovery threshold" hint="Consecutive successful checks before resolving.">
                  <Input
                    type="number"
                    min={1}
                    max={20}
                    value={form.recoveryThreshold}
                    onChange={(e) => update("recoveryThreshold", e.target.value)}
                  />
                </Field>
              </div>
            </section>

            {isHttp && (
              <section className="space-y-4">
                <h3 className="text-sm font-semibold">Request</h3>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="HTTP method">
                    <Select value={form.method} onValueChange={(value) => update("method", value)}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {MONITOR_METHODS.map((method) => (
                          <SelectItem key={method} value={method}>{method}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                  <Field label="Expected status codes" hint="Comma-separated, e.g. 200, 201, 204" error={fieldErrors.expectedStatusCodes}>
                    <Input value={form.expectedStatusCodes} onChange={(e) => update("expectedStatusCodes", e.target.value)} />
                  </Field>
                </div>
                {form.type === "keyword" && (
                  <div className="grid gap-4 sm:grid-cols-[1fr_auto]">
                    <Field label="Expected keyword" error={fieldErrors.expectedKeyword}>
                      <Input
                        value={form.expectedKeyword}
                        onChange={(e) => update("expectedKeyword", e.target.value)}
                        placeholder="status: healthy"
                        required
                      />
                    </Field>
                    <label className="flex items-end gap-2 pb-2 text-xs text-muted-foreground">
                      <Switch
                        checked={form.keywordCaseSensitive}
                        onCheckedChange={(checked) => update("keywordCaseSensitive", checked)}
                      />
                      Case sensitive
                    </label>
                  </div>
                )}
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Authentication">
                    <Select value={form.authType} onValueChange={(value) => update("authType", value as FormState["authType"])}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">None</SelectItem>
                        <SelectItem value="basic">Basic auth</SelectItem>
                        <SelectItem value="bearer">Bearer token</SelectItem>
                      </SelectContent>
                    </Select>
                  </Field>
                  {form.authType === "basic" && (
                    <Field label="Username">
                      <Input value={form.authUsername} onChange={(e) => update("authUsername", e.target.value)} autoComplete="off" />
                    </Field>
                  )}
                  {form.authType === "bearer" && (
                    <Field label="Token">
                      <Input type="password" value={form.authToken} onChange={(e) => update("authToken", e.target.value)} autoComplete="off" />
                    </Field>
                  )}
                </div>
                {form.authType === "basic" && (
                  <Field label="Password">
                    <Input type="password" value={form.authPassword} onChange={(e) => update("authPassword", e.target.value)} autoComplete="new-password" />
                  </Field>
                )}
                <details className="rounded-md border bg-muted/20 px-3 py-2">
                  <summary className="cursor-pointer text-xs font-medium">Advanced request options</summary>
                  <div className="mt-3 space-y-4">
                    <label className="flex items-start gap-3 rounded-md border p-3">
                      <Switch checked={form.verifyTls} onCheckedChange={(checked) => update("verifyTls", checked)} />
                      <span>
                        <span className="block text-xs font-medium">Verify TLS certificate</span>
                        <span className="mt-0.5 block text-[11px] leading-5 text-muted-foreground">
                          Disable only when the site serves working HTTP content on an invalid or expired certificate.
                          Certificate expiry should be tracked with a separate SSL monitor.
                        </span>
                      </span>
                    </label>
                    <Field label="Custom headers (JSON)" hint="Stored encrypted at rest. Do not include Host or Content-Length." error={fieldErrors.headersText}>
                      <Textarea
                        value={form.headersText}
                        onChange={(e) => update("headersText", e.target.value)}
                        placeholder={'{\n  "X-API-Key": "…"\n}'}
                        className="min-h-[90px] font-mono text-xs"
                      />
                    </Field>
                    {!["GET", "HEAD"].includes(form.method) && (
                      <Field label="Request body" hint="Sent as-is. Add a content-type header if needed.">
                        <Textarea
                          value={form.requestBody}
                          onChange={(e) => update("requestBody", e.target.value)}
                          placeholder={'{"ping": true}'}
                          className="min-h-[90px] font-mono text-xs"
                        />
                      </Field>
                    )}
                  </div>
                </details>
              </section>
            )}

            {form.type === "tcp" && (
              <section className="space-y-4">
                <h3 className="text-sm font-semibold">TCP configuration</h3>
                <Field label="Port" error={fieldErrors["config.port"]}>
                  <Input type="number" min={1} max={65535} value={form.port} onChange={(e) => update("port", e.target.value)} placeholder="443" />
                </Field>
              </section>
            )}

            {form.type === "dns" && (
              <section className="space-y-4">
                <h3 className="text-sm font-semibold">DNS configuration</h3>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Record type">
                    <Select value={form.dnsRecordType} onValueChange={(value) => update("dnsRecordType", value)}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {["A", "AAAA", "CNAME", "MX", "TXT", "NS"].map((record) => (
                          <SelectItem key={record} value={record}>{record}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                  <Field label="Expected value" hint="Optional substring to match in the record set.">
                    <Input value={form.dnsExpectedValue} onChange={(e) => update("dnsExpectedValue", e.target.value)} placeholder="203.0.113.10" />
                  </Field>
                </div>
              </section>
            )}

            {(form.type === "ssl" || form.type === "domain") && (
              <section className="space-y-4">
                <h3 className="text-sm font-semibold">{form.type === "ssl" ? "TLS configuration" : "Domain configuration"}</h3>
                <div className="grid gap-4 sm:grid-cols-2">
                  {form.type === "ssl" && (
                    <Field label="Port">
                      <Input type="number" min={1} max={65535} value={form.port} onChange={(e) => update("port", e.target.value)} placeholder="443" />
                    </Field>
                  )}
                  <Field label="Warn before expiry (days)">
                    <Input type="number" min={1} max={365} value={form.warnDays} onChange={(e) => update("warnDays", e.target.value)} />
                  </Field>
                </div>
              </section>
            )}

            {form.type === "heartbeat" && (
              <section className="space-y-4">
                <h3 className="text-sm font-semibold">Heartbeat configuration</h3>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Expected heartbeat interval (seconds)">
                    <Input
                      type="number"
                      min={30}
                      value={form.heartbeatIntervalSeconds}
                      onChange={(e) => update("heartbeatIntervalSeconds", e.target.value)}
                    />
                  </Field>
                  <Field label="Grace period (seconds)">
                    <Input
                      type="number"
                      min={5}
                      value={form.heartbeatGraceSeconds}
                      onChange={(e) => update("heartbeatGraceSeconds", e.target.value)}
                    />
                  </Field>
                </div>
                {heartbeatUrl && (
                  <div className="rounded-md border bg-muted/30 p-3">
                    <p className="text-xs font-medium">Heartbeat URL</p>
                    <div className="mt-1.5 flex items-center gap-2">
                      <code className="min-w-0 flex-1 truncate rounded bg-background px-2 py-1 font-mono text-[11px]">{heartbeatUrl}</code>
                      <Button
                        type="button"
                        variant="outline"
                        size="icon-sm"
                        onClick={() => {
                          navigator.clipboard?.writeText(heartbeatUrl);
                          toast.success("Copied");
                        }}
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                    <p className="mt-1.5 text-[11px] text-muted-foreground">
                      Send a GET or POST request from your cron job at least every {form.heartbeatIntervalSeconds}s. Treat this URL as a secret.
                    </p>
                  </div>
                )}
              </section>
            )}

            {canManageAlerts && channels.length > 0 && (
              <section className="space-y-3">
                <div>
                  <h3 className="text-sm font-semibold">Alert channels</h3>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Route this monitor&apos;s alerts to specific channels. Leave empty to use workspace-wide rules.
                  </p>
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  {channels.map((channel) => (
                    <label
                      key={channel.id}
                      className={cn(
                        "flex cursor-pointer items-center gap-2.5 rounded-md border p-2.5 text-sm",
                        selectedChannels.includes(channel.id) && "border-primary/40 bg-primary/5",
                      )}
                    >
                      <Checkbox
                        checked={selectedChannels.includes(channel.id)}
                        onCheckedChange={() => toggleChannel(channel.id)}
                      />
                      <span className="min-w-0 flex-1 truncate">{channel.name}</span>
                      <span className="text-[10px] uppercase text-muted-foreground">{channel.type}</span>
                    </label>
                  ))}
                </div>
                {monitorRule && !monitorRule.isActive && selectedChannels.length > 0 && (
                  <p className="text-[11px] text-amber-600">Saving will reactivate the monitor-specific alert rule.</p>
                )}
              </section>
            )}

            <section className="space-y-3">
              <Field label="Description" hint="Optional context for your team.">
                <Textarea
                  value={form.description}
                  onChange={(e) => update("description", e.target.value)}
                  placeholder="What this service does and who owns it."
                  className="min-h-[70px]"
                />
              </Field>
              <label className="flex items-start gap-3 rounded-md border p-3">
                <Switch
                  checked={form.allowPrivateTargets}
                  onCheckedChange={(checked) => update("allowPrivateTargets", checked)}
                />
                <span>
                  <span className="block text-xs font-medium">Allow private network targets</span>
                  <span className="mt-0.5 block text-[11px] leading-5 text-muted-foreground">
                    Only works on a worker explicitly configured as a private agent. Public workers always block
                    localhost, RFC1918, metadata and reserved addresses, including after DNS resolution and redirects.
                  </span>
                </span>
              </label>
            </section>

            {error && (
              <div className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
                {error}
              </div>
            )}
          </div>

          <div className="sticky bottom-0 flex items-center justify-between gap-3 border-t bg-background/95 px-6 py-4 backdrop-blur">
            <p className="hidden text-[11px] text-muted-foreground sm:block">
              Checks run from the monitoring worker, never from the browser.
            </p>
            <div className="ml-auto flex gap-2">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Plus className="mr-1.5 h-4 w-4" />}
                {saving ? "Saving…" : monitor ? "Save changes" : "Create monitor"}
              </Button>
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      {children}
      {hint && !error && <p className="text-[11px] leading-4 text-muted-foreground">{hint}</p>}
      {error && <p className="text-[11px] text-destructive">{error}</p>}
    </div>
  );
}
