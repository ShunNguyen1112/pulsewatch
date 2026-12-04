"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  Bell,
  BellRing,
  ChevronLeft,
  ChevronRight,
  Mail,
  MessageSquare,
  MessagesSquare,
  Pencil,
  Plus,
  Send,
  Trash2,
  Users,
  Webhook,
} from "lucide-react";
import { apiFetch, errorMessage, usePolling } from "@/lib/client";
import { can } from "@/lib/permissions";
import { useWorkspace } from "@/components/workspace-provider";
import { ALERT_CHANNEL_META, NOTIFICATION_EVENTS, TIMEZONES } from "@/lib/constants";
import type { NotificationEvent } from "@/db/schema";
import { cn, formatDateTime } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input, Textarea } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EmptyState, PageHeader, Spinner } from "@/components/ui/shared";
import { Skeleton } from "@/components/ui/skeleton";
import { ConfirmDialog } from "@/components/confirm-dialog";

type Channel = {
  id: string;
  name: string;
  type: "email" | "telegram" | "teams" | "slack" | "discord" | "webhook" | "inapp";
  config: Record<string, unknown>;
  isActive: boolean;
  lastTestAt: string | null;
  lastError: string | null;
  verifiedAt: string | null;
};

type Rule = {
  id: string;
  name: string;
  monitorId: string | null;
  monitorGroupId: string | null;
  channelIds: string[];
  events: NotificationEvent[];
  delaySeconds: number;
  repeatIntervalSeconds: number;
  escalationRules: Array<{ afterMinutes: number; channelIds: string[]; message?: string }>;
  schedule: { enabled: boolean; timezone: string; days: number[]; start: string; end: string };
  isActive: boolean;
};

type Monitor = { id: string; name: string; groupId: string | null };
type Group = { id: string; name: string };

type Log = {
  id: string;
  event: string;
  status: string;
  recipient: string | null;
  error: string | null;
  createdAt: string;
  sentAt: string | null;
  channelName: string | null;
  channelType: string | null;
  monitorName: string | null;
  incidentNumber: number | null;
};

const CHANNEL_ICONS = {
  email: Mail,
  telegram: Send,
  teams: Users,
  slack: MessageSquare,
  discord: MessagesSquare,
  webhook: Webhook,
  inapp: Bell,
};

export default function AlertsPage() {
  const { role, workspace } = useWorkspace();
  const [tab, setTab] = useState("channels");
  const { data: channelData, error: channelError, isLoading: channelsLoading, mutate: mutateChannels } = usePolling<{ channels: Channel[] }>("/api/alert-channels", 30_000);
  const { data: ruleData, mutate: mutateRules } = usePolling<{ rules: Rule[] }>("/api/alert-rules", 30_000);
  const { data: monitorsData } = usePolling<{ monitors: Monitor[]; groups: Group[] }>("/api/monitors", 60_000);
  const [channelOpen, setChannelOpen] = useState(false);
  const [editingChannel, setEditingChannel] = useState<Channel | null>(null);
  const [ruleOpen, setRuleOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<Rule | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ kind: "channel" | "rule"; id: string; name: string } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [testing, setTesting] = useState<string | null>(null);

  async function testChannel(channel: Channel) {
    setTesting(channel.id);
    try {
      await apiFetch(`/api/alert-channels/${channel.id}/test`, { method: "POST" });
      toast.success(`Test notification sent via ${channel.name}`);
      mutateChannels();
    } catch (err) {
      toast.error(errorMessage(err));
      mutateChannels();
    } finally {
      setTesting(null);
    }
  }

  async function remove() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const url = deleteTarget.kind === "channel" ? `/api/alert-channels/${deleteTarget.id}` : `/api/alert-rules/${deleteTarget.id}`;
      await apiFetch(url, { method: "DELETE" });
      toast.success("Deleted");
      setDeleteTarget(null);
      if (deleteTarget.kind === "channel") mutateChannels();
      else mutateRules();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setDeleting(false);
    }
  }

  if (channelsLoading && !channelData) return <AlertsSkeleton />;
  if (channelError && !channelData) {
    return (
      <div className="page-container">
        <PageHeader title="Alert Channels" />
        <Card><EmptyState icon={BellRing} title="Could not load alert channels" description={channelError.message} action={<Button onClick={() => mutateChannels()}>Retry</Button>} /></Card>
      </div>
    );
  }

  const channels = channelData?.channels ?? [];
  const rules = ruleData?.rules ?? [];
  const monitors = monitorsData?.monitors ?? [];
  const groups = monitorsData?.groups ?? [];

  return (
    <div className="page-container">
      <PageHeader
        title="Alert Channels"
        description="Route incidents, recoveries and expiry warnings to the channels your team already watches."
        actions={
          can(role, "channels:manage") ? (
            <>
              <Button variant="outline" size="sm" onClick={() => { setEditingRule(null); setRuleOpen(true); }}><Plus className="mr-1.5 h-3.5 w-3.5" /> New rule</Button>
              <Button size="sm" onClick={() => { setEditingChannel(null); setChannelOpen(true); }}><Plus className="mr-1.5 h-3.5 w-3.5" /> New channel</Button>
            </>
          ) : undefined
        }
      />

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="channels">Channels <span className="ml-1.5 text-muted-foreground">{channels.length}</span></TabsTrigger>
          <TabsTrigger value="rules">Rules <span className="ml-1.5 text-muted-foreground">{rules.length}</span></TabsTrigger>
          <TabsTrigger value="log">Delivery log</TabsTrigger>
        </TabsList>
      </Tabs>

      {tab === "channels" && (
        <div className="mt-4 space-y-3">
          {channels.length === 0 ? (
            <Card><EmptyState icon={BellRing} title="No alert channels" description="Add email, Telegram, Slack, Teams, Discord, webhook or in-app delivery." action={can(role, "channels:manage") ? <Button onClick={() => setChannelOpen(true)}><Plus className="mr-1.5 h-3.5 w-3.5" /> Add channel</Button> : undefined} /></Card>
          ) : (
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {channels.map((channel) => {
                const Icon = CHANNEL_ICONS[channel.type] ?? Bell;
                return (
                  <Card key={channel.id}>
                    <CardContent className="p-4">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border bg-muted/30"><Icon className="h-4 w-4" /></span>
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium">{channel.name}</p>
                            <p className="text-[11px] text-muted-foreground">
                              {ALERT_CHANNEL_META[channel.type].label}
                              {channel.type === "email" && channel.config.provider === "resend" ? " · Resend" : ""}
                              {channel.type === "email" && channel.config.provider === "smtp" ? " · SMTP" : ""}
                            </p>
                          </div>
                        </div>
                        <Badge variant={channel.isActive ? "outline" : "muted"} className={channel.isActive ? "border-emerald-200 text-emerald-700 dark:border-emerald-900 dark:text-emerald-400" : ""}>
                          {channel.isActive ? "Active" : "Paused"}
                        </Badge>
                      </div>
                      {channel.type === "email" && Array.isArray(channel.config.recipients) && (
                        <p className="mt-2 truncate text-[10px] text-muted-foreground" title={(channel.config.recipients as string[]).join(", ")}>
                          Recipients: {(channel.config.recipients as string[]).join(", ")}
                        </p>
                      )}
                      {channel.lastError && <p className="mt-2 line-clamp-2 rounded bg-red-50 px-2 py-1 text-[10px] text-red-700 dark:bg-red-950/30 dark:text-red-300">{channel.lastError}</p>}
                      <p className="mt-2 text-[10px] text-muted-foreground">
                        {channel.lastTestAt ? `Last test ${formatDateTime(channel.lastTestAt, workspace.timezone)}` : "Never tested"}
                      </p>
                      {can(role, "channels:manage") && (
                        <div className="mt-3 flex items-center gap-1 border-t pt-2">
                          <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => testChannel(channel)} disabled={testing === channel.id}>
                            {testing === channel.id ? <Spinner className="mr-1" /> : <Send className="mr-1 h-3 w-3" />} Test
                          </Button>
                          <Button variant="ghost" size="icon-sm" onClick={() => { setEditingChannel(channel); setChannelOpen(true); }}><Pencil className="h-3.5 w-3.5" /></Button>
                          <Button variant="ghost" size="icon-sm" className="ml-auto text-muted-foreground hover:text-red-600" onClick={() => setDeleteTarget({ kind: "channel", id: channel.id, name: channel.name })}><Trash2 className="h-3.5 w-3.5" /></Button>
                        </div>
                      )}
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}

      {tab === "rules" && (
        <div className="mt-4 space-y-3">
          {rules.length === 0 ? (
            <Card><EmptyState icon={BellRing} title="No alert rules" description="A rule connects monitor events to one or more channels." action={can(role, "channels:manage") ? <Button onClick={() => setRuleOpen(true)}><Plus className="mr-1.5 h-3.5 w-3.5" /> Create rule</Button> : undefined} /></Card>
          ) : (
            rules.map((rule) => (
              <Card key={rule.id}>
                <CardContent className="flex flex-col gap-3 p-4 lg:flex-row lg:items-start lg:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-medium">{rule.name}</p>
                      <Badge variant={rule.isActive ? "outline" : "muted"}>{rule.isActive ? "Active" : "Paused"}</Badge>
                      <Badge variant="muted">
                        {rule.monitorId ? monitors.find((m) => m.id === rule.monitorId)?.name ?? "Monitor" : rule.monitorGroupId ? groups.find((g) => g.id === rule.monitorGroupId)?.name ?? "Group" : "All monitors"}
                      </Badge>
                    </div>
                    <p className="mt-1.5 text-[11px] text-muted-foreground">
                      {rule.events.map((event) => NOTIFICATION_EVENTS[event]).join(" · ")}
                    </p>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {rule.channelIds.map((id) => {
                        const channel = channels.find((c) => c.id === id);
                        return channel ? <Badge key={id} variant="outline" className="text-[10px]">{channel.name}</Badge> : null;
                      })}
                    </div>
                    <p className="mt-2 text-[10px] text-muted-foreground">
                      Delay {rule.delaySeconds}s · Repeat {rule.repeatIntervalSeconds > 0 ? `${rule.repeatIntervalSeconds}s` : "off"} · {rule.escalationRules.length} escalation level{rule.escalationRules.length === 1 ? "" : "s"} · {rule.schedule.enabled ? `schedule ${rule.schedule.start}–${rule.schedule.end} ${rule.schedule.timezone}` : "always on"}
                    </p>
                  </div>
                  {can(role, "channels:manage") && (
                    <div className="flex shrink-0 gap-1">
                      <Button variant="ghost" size="icon-sm" onClick={() => { setEditingRule(rule); setRuleOpen(true); }}><Pencil className="h-3.5 w-3.5" /></Button>
                      <Button variant="ghost" size="icon-sm" className="text-muted-foreground hover:text-red-600" onClick={() => setDeleteTarget({ kind: "rule", id: rule.id, name: rule.name })}><Trash2 className="h-3.5 w-3.5" /></Button>
                    </div>
                  )}
                </CardContent>
              </Card>
            ))
          )}
        </div>
      )}

      {tab === "log" && <NotificationLog workspace={workspace} />}

      <ChannelDialog open={channelOpen} onOpenChange={(open) => { setChannelOpen(open); if (!open) setEditingChannel(null); }} channel={editingChannel} onSaved={() => mutateChannels()} />
      <RuleDialog
        open={ruleOpen}
        onOpenChange={(open) => { setRuleOpen(open); if (!open) setEditingRule(null); }}
        rule={editingRule}
        channels={channels}
        monitors={monitors}
        groups={groups}
        onSaved={() => mutateRules()}
      />
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title={`Delete ${deleteTarget?.name ?? "item"}?`}
        description={deleteTarget?.kind === "channel" ? "Delivery history is retained, but this channel will no longer receive alerts." : "Monitor events will no longer be delivered by this rule."}
        confirmLabel="Delete"
        destructive
        loading={deleting}
        onConfirm={remove}
      />
    </div>
  );
}

function NotificationLog({ workspace }: { workspace: { timezone: string } }) {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState("all");
  const query = new URLSearchParams({ page: String(page), pageSize: "25" });
  if (status !== "all") query.set("status", status);
  const { data, isLoading } = usePolling<{ notifications: Log[]; pagination: { page: number; totalPages: number; total: number } }>(`/api/notifications?${query.toString()}`, 30_000);

  return (
    <Card className="mt-4">
      <div className="flex items-center justify-between border-b p-3">
        <p className="text-sm font-medium">Delivery history</p>
        <Select value={status} onValueChange={(value) => { setStatus(value); setPage(1); }}>
          <SelectTrigger className="h-8 w-[130px] text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            <SelectItem value="sent">Sent</SelectItem>
            <SelectItem value="failed">Failed</SelectItem>
            <SelectItem value="suppressed">Suppressed</SelectItem>
            <SelectItem value="pending">Pending</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <CardContent className="p-0">
        {isLoading && !data ? (
          <div className="space-y-2 p-4">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-9" />)}</div>
        ) : (data?.notifications.length ?? 0) === 0 ? (
          <EmptyState icon={Bell} title="No notification history" description="Delivery attempts and failures will appear here." />
        ) : (
          <>
            <Table>
              <TableHeader><TableRow><TableHead>Time</TableHead><TableHead>Event</TableHead><TableHead>Channel</TableHead><TableHead>Monitor</TableHead><TableHead>Status</TableHead><TableHead>Detail</TableHead></TableRow></TableHeader>
              <TableBody>
                {data?.notifications.map((log) => (
                  <TableRow key={log.id}>
                    <TableCell className="whitespace-nowrap text-xs text-muted-foreground">{formatDateTime(log.createdAt, workspace.timezone)}</TableCell>
                    <TableCell className="text-xs">{NOTIFICATION_EVENTS[log.event as NotificationEvent] ?? log.event}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{log.channelName ?? "—"}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{log.monitorName ?? "—"}{log.incidentNumber ? ` · INC-${log.incidentNumber}` : ""}</TableCell>
                    <TableCell>
                      <Badge variant="outline" className={cn("capitalize", log.status === "sent" ? "border-emerald-200 text-emerald-700 dark:border-emerald-900 dark:text-emerald-400" : log.status === "failed" ? "border-red-200 text-red-700 dark:border-red-900 dark:text-red-400" : "text-muted-foreground")}>{log.status}</Badge>
                    </TableCell>
                    <TableCell className="max-w-[280px] truncate text-[11px] text-muted-foreground" title={log.error ?? log.recipient ?? ""}>{log.error ?? log.recipient ?? "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <div className="flex items-center justify-between border-t px-4 py-2.5">
              <p className="text-[11px] text-muted-foreground">{data?.pagination.total.toLocaleString()} notifications</p>
              <div className="flex gap-1">
                <Button variant="outline" size="icon-sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}><ChevronLeft className="h-3.5 w-3.5" /></Button>
                <Button variant="outline" size="icon-sm" disabled={page >= (data?.pagination.totalPages ?? 1)} onClick={() => setPage((p) => p + 1)}><ChevronRight className="h-3.5 w-3.5" /></Button>
              </div>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

type ChannelConfigState = {
  provider: "resend" | "smtp";
  from: string;
  recipients: string;
  subjectPrefix: string;
  botToken: string;
  chatId: string;
  webhookUrl: string;
  url: string;
  secret: string;
  headersText: string;
};

function ChannelDialog({
  open,
  onOpenChange,
  channel,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  channel: Channel | null;
  onSaved: () => void;
}) {
  const [name, setName] = useState("");
  const [type, setType] = useState<Channel["type"]>("email");
  const [isActive, setIsActive] = useState(true);
  const [config, setConfig] = useState<ChannelConfigState>({ provider: "resend", from: "", recipients: "", subjectPrefix: "", botToken: "", chatId: "", webhookUrl: "", url: "", secret: "", headersText: "" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName(channel?.name ?? "");
    setType(channel?.type ?? "email");
    setIsActive(channel?.isActive ?? true);
    setError(null);
    const c = channel?.config ?? {};
    setConfig({
      provider: c.provider === "smtp" ? "smtp" : c.provider === "resend" ? "resend" : "smtp",
      from: String(c.from ?? ""),
      recipients: Array.isArray(c.recipients) ? (c.recipients as string[]).join(", ") : "",
      subjectPrefix: String(c.subjectPrefix ?? ""),
      botToken: String(c.botToken ?? ""),
      chatId: String(c.chatId ?? ""),
      webhookUrl: String(c.webhookUrl ?? ""),
      url: String(c.url ?? ""),
      secret: String(c.secret ?? ""),
      headersText: c.headers ? JSON.stringify(c.headers, null, 2) : "",
    });
  }, [open, channel]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      let built: Record<string, unknown> = {};
      if (type === "email") {
        built = {
          provider: config.provider,
          from: config.from.trim() || undefined,
          recipients: config.recipients.split(",").map((r) => r.trim()).filter(Boolean),
          subjectPrefix: config.subjectPrefix || undefined,
        };
      } else if (type === "telegram") built = { botToken: config.botToken, chatId: config.chatId };
      else if (type === "slack" || type === "discord" || type === "teams") built = { webhookUrl: config.webhookUrl };
      else if (type === "webhook") {
        let headers: Record<string, string> | undefined;
        if (config.headersText.trim()) {
          try {
            headers = JSON.parse(config.headersText) as Record<string, string>;
          } catch {
            throw new Error("Webhook headers must be valid JSON");
          }
        }
        built = { url: config.url, secret: config.secret || undefined, headers };
      }
      const payload = { name, type, isActive, config: built };
      if (channel) await apiFetch(`/api/alert-channels/${channel.id}`, { method: "PATCH", json: payload });
      else await apiFetch("/api/alert-channels", { method: "POST", json: payload });
      toast.success(channel ? "Channel updated" : "Channel created");
      onOpenChange(false);
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] max-w-xl overflow-y-auto">
        <form onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>{channel ? "Edit alert channel" : "New alert channel"}</DialogTitle>
            <DialogDescription>Credentials are encrypted with AES-256-GCM before they are stored.</DialogDescription>
          </DialogHeader>
          <div className="mt-5 space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5"><Label>Name</Label><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Primary on-call" required /></div>
              <div className="space-y-1.5">
                <Label>Type</Label>
                <Select value={type} onValueChange={(value) => setType(value as Channel["type"])} disabled={Boolean(channel)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{(Object.keys(ALERT_CHANNEL_META) as Channel["type"][]).map((value) => <SelectItem key={value} value={value}>{ALERT_CHANNEL_META[value].label}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            </div>
            {type === "email" && (
              <>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label>Delivery provider</Label>
                    <Select value={config.provider} onValueChange={(value) => setConfig((c) => ({ ...c, provider: value as "resend" | "smtp" }))}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="resend">Resend API</SelectItem>
                        <SelectItem value="smtp">SMTP server</SelectItem>
                      </SelectContent>
                    </Select>
                    <p className="text-[10px] text-muted-foreground">Configure the workspace key in Settings → Email delivery.</p>
                  </div>
                  <div className="space-y-1.5">
                    <Label>From address</Label>
                    <Input value={config.from} onChange={(e) => setConfig((c) => ({ ...c, from: e.target.value }))} placeholder="PulseWatch Alerts <alerts@boo.vn>" />
                    <p className="text-[10px] text-muted-foreground">Optional. Defaults to the workspace From address / SMTP_FROM.</p>
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label>Recipients</Label>
                  <Input value={config.recipients} onChange={(e) => setConfig((c) => ({ ...c, recipients: e.target.value }))} placeholder="oncall@example.com, ops@example.com" required />
                  <p className="text-[10px] text-muted-foreground">Comma-separated. This is where every alert for this channel is delivered.</p>
                </div>
                <div className="space-y-1.5"><Label>Subject prefix</Label><Input value={config.subjectPrefix} onChange={(e) => setConfig((c) => ({ ...c, subjectPrefix: e.target.value }))} placeholder="[Production]" /></div>
              </>
            )}
            {type === "telegram" && (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5"><Label>Bot token</Label><Input value={config.botToken} onChange={(e) => setConfig((c) => ({ ...c, botToken: e.target.value }))} placeholder="123456:ABC…" required /></div>
                <div className="space-y-1.5"><Label>Chat ID</Label><Input value={config.chatId} onChange={(e) => setConfig((c) => ({ ...c, chatId: e.target.value }))} placeholder="-100123456789" required /></div>
              </div>
            )}
            {(type === "slack" || type === "discord" || type === "teams") && (
              <div className="space-y-1.5"><Label>Incoming webhook URL</Label><Input value={config.webhookUrl} onChange={(e) => setConfig((c) => ({ ...c, webhookUrl: e.target.value }))} placeholder="https://hooks.slack.com/services/…" required /><p className="text-[10px] text-muted-foreground">Private and reserved addresses are blocked by SSRF protection.</p></div>
            )}
            {type === "webhook" && (
              <>
                <div className="space-y-1.5"><Label>Endpoint URL</Label><Input value={config.url} onChange={(e) => setConfig((c) => ({ ...c, url: e.target.value }))} placeholder="https://ops.example.com/hooks/pulsewatch" required /></div>
                <div className="space-y-1.5"><Label>Signing secret</Label><Input type="password" value={config.secret} onChange={(e) => setConfig((c) => ({ ...c, secret: e.target.value }))} placeholder="At least 16 characters" /><p className="text-[10px] text-muted-foreground">Requests include X-PulseWatch-Signature: sha256=HMAC(body).</p></div>
                <div className="space-y-1.5"><Label>Extra headers (JSON)</Label><Textarea value={config.headersText} onChange={(e) => setConfig((c) => ({ ...c, headersText: e.target.value }))} className="min-h-[70px] font-mono text-xs" placeholder={'{\n  "X-Custom": "value"\n}'} /></div>
              </>
            )}
            {type === "inapp" && <p className="rounded-md border bg-muted/30 p-3 text-xs text-muted-foreground">In-app notifications appear in the bell menu for every workspace member.</p>}
            <label className="flex items-center gap-3 rounded-md border p-3"><Switch checked={isActive} onCheckedChange={setIsActive} /><span className="text-sm">Channel is active</span></label>
            {error && <div className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">{error}</div>}
          </div>
          <DialogFooter className="mt-5"><Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button><Button type="submit" disabled={saving}>{saving ? "Saving…" : channel ? "Save changes" : "Create channel"}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RuleDialog({
  open,
  onOpenChange,
  rule,
  channels,
  monitors,
  groups,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  rule: Rule | null;
  channels: Channel[];
  monitors: Monitor[];
  groups: Group[];
  onSaved: () => void;
}) {
  const [name, setName] = useState("");
  const [scope, setScope] = useState("all");
  const [targetId, setTargetId] = useState("");
  const [channelIds, setChannelIds] = useState<string[]>([]);
  const [events, setEvents] = useState<NotificationEvent[]>(["monitor_down", "monitor_recovered"]);
  const [delaySeconds, setDelaySeconds] = useState(0);
  const [repeatSeconds, setRepeatSeconds] = useState(0);
  const [scheduleEnabled, setScheduleEnabled] = useState(false);
  const [scheduleStart, setScheduleStart] = useState("00:00");
  const [scheduleEnd, setScheduleEnd] = useState("23:59");
  const [scheduleTimezone, setScheduleTimezone] = useState("UTC");
  const [scheduleDays, setScheduleDays] = useState<number[]>([0, 1, 2, 3, 4, 5, 6]);
  const [escalations, setEscalations] = useState<Array<{ afterMinutes: number; channelIds: string[] }>>([]);
  const [isActive, setIsActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName(rule?.name ?? "");
    setScope(rule?.monitorId ? "monitor" : rule?.monitorGroupId ? "group" : "all");
    setTargetId(rule?.monitorId ?? rule?.monitorGroupId ?? "");
    setChannelIds(rule?.channelIds ?? []);
    setEvents(rule?.events ?? ["monitor_down", "monitor_recovered"]);
    setDelaySeconds(rule?.delaySeconds ?? 0);
    setRepeatSeconds(rule?.repeatIntervalSeconds ?? 0);
    setScheduleEnabled(rule?.schedule.enabled ?? false);
    setScheduleStart(rule?.schedule.start ?? "00:00");
    setScheduleEnd(rule?.schedule.end ?? "23:59");
    setScheduleTimezone(rule?.schedule.timezone ?? "UTC");
    setScheduleDays(rule?.schedule.days ?? [0, 1, 2, 3, 4, 5, 6]);
    setEscalations(rule?.escalationRules?.map((e) => ({ afterMinutes: e.afterMinutes, channelIds: e.channelIds })) ?? []);
    setIsActive(rule?.isActive ?? true);
    setError(null);
  }, [open, rule]);

  function toggle(list: string[], value: string): string[] {
    return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      if (channelIds.length === 0) throw new Error("Select at least one channel");
      if (events.length === 0) throw new Error("Select at least one event");
      if (scheduleEnabled && scheduleDays.length === 0) throw new Error("Select at least one day for the schedule");
      const payload = {
        name,
        monitorId: scope === "monitor" ? targetId : null,
        monitorGroupId: scope === "group" ? targetId : null,
        channelIds,
        events,
        delaySeconds,
        repeatIntervalSeconds: repeatSeconds,
        escalationRules: escalations.filter((e) => e.channelIds.length > 0),
        schedule: { enabled: scheduleEnabled, timezone: scheduleTimezone, days: scheduleDays, start: scheduleStart, end: scheduleEnd },
        isActive,
      };
      if (scope !== "all" && !targetId) throw new Error("Choose a monitor or group");
      if (rule) await apiFetch(`/api/alert-rules/${rule.id}`, { method: "PATCH", json: payload });
      else await apiFetch("/api/alert-rules", { method: "POST", json: payload });
      toast.success(rule ? "Alert rule updated" : "Alert rule created");
      onOpenChange(false);
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] max-w-2xl overflow-y-auto">
        <form onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>{rule ? "Edit alert rule" : "New alert rule"}</DialogTitle>
            <DialogDescription>Choose which events reach which channels, with optional delay, repeat, escalation and schedule.</DialogDescription>
          </DialogHeader>
          <div className="mt-5 space-y-5">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5"><Label>Rule name</Label><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Critical production alerts" required /></div>
              <div className="space-y-1.5">
                <Label>Scope</Label>
                <Select value={scope} onValueChange={(value) => { setScope(value); setTargetId(""); }}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="all">All monitors</SelectItem><SelectItem value="group">Monitor group</SelectItem><SelectItem value="monitor">Single monitor</SelectItem></SelectContent>
                </Select>
              </div>
            </div>
            {scope !== "all" && (
              <div className="space-y-1.5">
                <Label>{scope === "group" ? "Group" : "Monitor"}</Label>
                <Select value={targetId} onValueChange={setTargetId}>
                  <SelectTrigger><SelectValue placeholder="Select…" /></SelectTrigger>
                  <SelectContent>
                    {(scope === "group" ? groups : monitors).map((item) => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            )}
            <div className="space-y-2">
              <Label>Channels</Label>
              <div className="grid gap-1 sm:grid-cols-2">
                {channels.map((channel) => (
                  <label key={channel.id} className="flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-2 text-sm">
                    <Checkbox checked={channelIds.includes(channel.id)} onCheckedChange={() => setChannelIds((list) => toggle(list, channel.id))} />
                    <span className="truncate">{channel.name}</span>
                    <span className="ml-auto text-[10px] uppercase text-muted-foreground">{channel.type}</span>
                  </label>
                ))}
              </div>
            </div>
            <div className="space-y-2">
              <Label>Events</Label>
              <div className="grid gap-1 sm:grid-cols-2">
                {(Object.keys(NOTIFICATION_EVENTS) as NotificationEvent[]).filter((event) => event !== "test").map((event) => (
                  <label key={event} className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 text-sm">
                    <Checkbox checked={events.includes(event)} onCheckedChange={() => setEvents((list) => toggle(list, event) as NotificationEvent[])} />
                    {NOTIFICATION_EVENTS[event]}
                  </label>
                ))}
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Alert delay (seconds)</Label>
                <Input type="number" min={0} max={86400} value={delaySeconds} onChange={(e) => setDelaySeconds(Math.max(0, Number(e.target.value)))} />
                <p className="text-[10px] text-muted-foreground">Wait this long before sending down alerts. Recovery cancels the pending alert.</p>
              </div>
              <div className="space-y-1.5">
                <Label>Repeat while open (seconds)</Label>
                <Input type="number" min={0} max={86400} value={repeatSeconds} onChange={(e) => setRepeatSeconds(Math.max(0, Number(e.target.value)))} />
                <p className="text-[10px] text-muted-foreground">0 disables repetition. 3600 repeats hourly.</p>
              </div>
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between"><Label>Escalation</Label><Button type="button" variant="outline" size="sm" onClick={() => setEscalations((list) => [...list, { afterMinutes: 15, channelIds: [] }])}><Plus className="mr-1 h-3 w-3" /> Add level</Button></div>
              {escalations.map((escalation, index) => (
                <div key={index} className="space-y-2 rounded-md border p-3">
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-muted-foreground">After</span>
                    <Input type="number" min={1} value={escalation.afterMinutes} onChange={(e) => setEscalations((list) => list.map((item, i) => i === index ? { ...item, afterMinutes: Number(e.target.value) } : item))} className="h-7 w-20 text-xs" />
                    <span className="text-xs text-muted-foreground">minutes, notify</span>
                    <Button type="button" variant="ghost" size="icon-sm" className="ml-auto" onClick={() => setEscalations((list) => list.filter((_, i) => i !== index))}><Trash2 className="h-3.5 w-3.5" /></Button>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {channels.map((channel) => (
                      <label key={channel.id} className="flex items-center gap-1.5 text-xs">
                        <Checkbox checked={escalation.channelIds.includes(channel.id)} onCheckedChange={() => setEscalations((list) => list.map((item, i) => i === index ? { ...item, channelIds: toggle(item.channelIds, channel.id) } : item))} />
                        {channel.name}
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            <div className="space-y-2 rounded-md border p-3">
              <label className="flex items-center gap-3"><Switch checked={scheduleEnabled} onCheckedChange={setScheduleEnabled} /><span className="text-sm">Only notify during a schedule</span></label>
              {scheduleEnabled && (
                <div className="space-y-3 border-t pt-3">
                  <div className="grid gap-2 sm:grid-cols-3">
                    <div className="space-y-1"><Label className="text-xs">Start</Label><Input type="time" value={scheduleStart} onChange={(e) => setScheduleStart(e.target.value)} /></div>
                    <div className="space-y-1"><Label className="text-xs">End</Label><Input type="time" value={scheduleEnd} onChange={(e) => setScheduleEnd(e.target.value)} /></div>
                    <div className="space-y-1"><Label className="text-xs">Timezone</Label><Select value={scheduleTimezone} onValueChange={setScheduleTimezone}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{TIMEZONES.map((tz) => <SelectItem key={tz} value={tz}>{tz}</SelectItem>)}</SelectContent></Select></div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day, index) => (
                      <label key={day} className="flex items-center gap-1 text-xs"><Checkbox checked={scheduleDays.includes(index)} onCheckedChange={() => setScheduleDays((days) => toggle(days.map(String), String(index)).map(Number))} />{day}</label>
                    ))}
                  </div>
                </div>
              )}
            </div>
            <label className="flex items-center gap-3 rounded-md border p-3"><Switch checked={isActive} onCheckedChange={setIsActive} /><span className="text-sm">Rule is active</span></label>
            {error && <div className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">{error}</div>}
          </div>
          <DialogFooter className="mt-5"><Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button><Button type="submit" disabled={saving}>{saving ? "Saving…" : rule ? "Save changes" : "Create rule"}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function AlertsSkeleton() {
  return (
    <div className="page-container">
      <div className="mb-6 flex justify-between"><div className="space-y-2"><Skeleton className="h-7 w-52" /><Skeleton className="h-4 w-96" /></div><Skeleton className="h-9 w-32" /></div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-40" />)}</div>
    </div>
  );
}
