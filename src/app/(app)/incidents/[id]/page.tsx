"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { toast } from "sonner";
import {
  Activity,
  ArrowLeft,
  Bell,
  CheckCircle2,
  ChevronRight,
  Clock3,
  Download,
  Eye,
  Globe2,
  MessageSquare,
  Save,
  Send,
  Siren,
  StickyNote,
  Timer,
  UserRound,
  Wrench,
} from "lucide-react";
import { apiFetch, errorMessage, useApi, usePolling } from "@/lib/client";
import { useWorkspace } from "@/components/workspace-provider";
import { cn, formatDateTime, formatDuration } from "@/lib/utils";
import { DOWNTIME_CLASSES, INCIDENT_STATUS_META, ROOT_CAUSES, SEVERITY_META } from "@/lib/constants";
import type { DowntimeClassification, RootCause, Severity } from "@/db/schema";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState, Spinner } from "@/components/ui/shared";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/status-badge";

type Incident = {
  id: string;
  number: number;
  title: string;
  summary: string | null;
  status: "open" | "acknowledged" | "resolved";
  severity: Severity;
  startedAt: string;
  detectedAt: string;
  acknowledgedAt: string | null;
  acknowledgedBy: string | null;
  resolvedAt: string | null;
  resolvedBy: string | null;
  durationSeconds: number | null;
  errorType: string | null;
  rootCause: RootCause;
  downtimeClassification: DowntimeClassification;
  assignedTo: string | null;
  resolutionNotes: string | null;
  isPublic: boolean;
  escalationLevel: number;
  monitor: {
    id: string;
    name: string;
    type: string;
    target: string;
    intervalSeconds: number;
  };
};

type Event = {
  id: string;
  type: string;
  message: string;
  actorLabel: string | null;
  isPublic: boolean;
  metadata: Record<string, unknown>;
  createdAt: string;
};

type Note = { id: string; body: string; isInternal: boolean; createdAt: string; authorName: string | null };
type Member = { id: string; name: string; email: string; role: string };
type Page = { id: string; name: string; slug: string };

type DetailResponse = {
  incident: Incident;
  events: Event[];
  notes: Note[];
  members: Member[];
  statusPages: Page[];
  permissions: { manage: boolean; delete: boolean };
};

const EVENT_ICONS: Record<string, typeof Siren> = {
  detected: Siren,
  acknowledged: Eye,
  assigned: UserRound,
  severity_changed: Activity,
  root_cause_changed: Wrench,
  classification_changed: Wrench,
  note: StickyNote,
  public_update: Globe2,
  recovered: CheckCircle2,
  notification: Bell,
  status_page: Globe2,
};

export default function IncidentDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { workspace } = useWorkspace();
  const { data, error, isLoading, mutate } = usePolling<DetailResponse>(`/api/incidents/${id}`, 20_000);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [resolveOpen, setResolveOpen] = useState(false);
  const [resolveNotes, setResolveNotes] = useState("");
  const [resolveCause, setResolveCause] = useState<RootCause>("unknown");
  const [resolveClass, setResolveClass] = useState<DowntimeClassification>("unknown");
  const [updateOpen, setUpdateOpen] = useState(false);
  const [updateTitle, setUpdateTitle] = useState("");
  const [updateBody, setUpdateBody] = useState("");
  const [updateStatus, setUpdateStatus] = useState("investigating");
  const [updatePageId, setUpdatePageId] = useState("");
  const [rootCause, setRootCause] = useState<RootCause | null>(null);
  const [classification, setClassification] = useState<DowntimeClassification | null>(null);

  const incident = data?.incident;
  const memberById = useMemo(() => new Map((data?.members ?? []).map((m) => [m.id, m])), [data]);

  async function act(action: Record<string, unknown>, key = "action") {
    setBusy(key);
    try {
      await apiFetch(`/api/incidents/${id}`, { method: "PATCH", json: action });
      toast.success("Incident updated");
      await mutate();
      return true;
    } catch (err) {
      toast.error(errorMessage(err));
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function submitNote(event: React.FormEvent) {
    event.preventDefault();
    if (!note.trim()) return;
    const ok = await act({ action: "note", body: note.trim(), isInternal: true }, "note");
    if (ok) setNote("");
  }

  async function resolve(event: React.FormEvent) {
    event.preventDefault();
    const ok = await act(
      {
        action: "resolve",
        resolutionNotes: resolveNotes || undefined,
        rootCause: resolveCause,
        downtimeClassification: resolveClass,
      },
      "resolve",
    );
    if (ok) setResolveOpen(false);
  }

  async function publishUpdate(event: React.FormEvent) {
    event.preventDefault();
    const ok = await act(
      {
        action: "public_update",
        title: updateTitle || incident?.title,
        body: updateBody,
        status: updateStatus,
        statusPageId: updatePageId || undefined,
      },
      "publish",
    );
    if (ok) {
      setUpdateOpen(false);
      setUpdateTitle("");
      setUpdateBody("");
    }
  }

  if (isLoading && !data) return <IncidentSkeleton />;
  if (error && !data) {
    return (
      <div className="page-container">
        <Button variant="ghost" size="sm" asChild className="mb-4"><Link href="/incidents"><ArrowLeft className="mr-1.5 h-4 w-4" /> Incidents</Link></Button>
        <Card><EmptyState icon={Siren} title="Incident could not load" description={error.message} action={<Button onClick={() => mutate()}>Retry</Button>} /></Card>
      </div>
    );
  }
  if (!incident || !data) return null;

  const currentCause = rootCause ?? incident.rootCause;
  const currentClass = classification ?? incident.downtimeClassification;
  const assigned = incident.assignedTo ? memberById.get(incident.assignedTo) : null;

  return (
    <div className="page-container">
      <div className="mb-4 flex items-center gap-2 text-xs text-muted-foreground">
        <Link href="/incidents" className="inline-flex items-center gap-1 hover:text-foreground"><ArrowLeft className="h-3.5 w-3.5" /> Incidents</Link>
        <ChevronRight className="h-3 w-3" />
        <span className="text-foreground">INC-{incident.number}</span>
      </div>

      <div className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <Badge className={cn("border-transparent", SEVERITY_META[incident.severity].className)}>{SEVERITY_META[incident.severity].label}</Badge>
            <Badge variant="outline" className={cn("capitalize", INCIDENT_STATUS_META[incident.status].className)}>{incident.status}</Badge>
            <span className="font-mono text-xs text-muted-foreground">INC-{incident.number}</span>
          </div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">{incident.title}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            <Link href={`/monitors/${incident.monitor.id}`} className="font-medium text-foreground hover:underline">{incident.monitor.name}</Link>
            {" · "}{incident.monitor.type} · Started {formatDateTime(incident.startedAt, workspace.timezone)}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" asChild>
            <a href={`/api/incidents/${id}/export`}><Download className="mr-1.5 h-3.5 w-3.5" /> Export history</a>
          </Button>
          {data.permissions.manage && incident.status === "open" && (
            <Button variant="outline" size="sm" onClick={() => act({ action: "acknowledge" }, "ack")} disabled={busy !== null}>
              {busy === "ack" ? <Spinner className="mr-1.5" /> : <Eye className="mr-1.5 h-3.5 w-3.5" />} Acknowledge
            </Button>
          )}
          {data.permissions.manage && incident.status !== "resolved" && (
            <Button size="sm" onClick={() => { setResolveCause(incident.rootCause); setResolveClass(incident.downtimeClassification); setResolveNotes(incident.resolutionNotes ?? ""); setResolveOpen(true); }}>
              <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" /> Resolve
            </Button>
          )}
        </div>
      </div>

      {incident.status !== "resolved" ? (
        <div className="mb-4 flex items-center gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">
          <span className="relative flex h-2 w-2">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-400 opacity-70" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-red-500" />
          </span>
          <span className="font-medium">Incident ongoing</span>
          <span className="text-xs opacity-80">Detection delay {formatDuration((new Date(incident.detectedAt).getTime() - new Date(incident.startedAt).getTime()) / 1000)}</span>
        </div>
      ) : (
        <div className="mb-4 flex items-center gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
          <CheckCircle2 className="h-4 w-4" />
          <span className="font-medium">Resolved</span>
          <span className="text-xs opacity-80">{formatDateTime(incident.resolvedAt, workspace.timezone)} · duration {formatDuration(incident.durationSeconds)}</span>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
        <Info label="Started" value={formatDateTime(incident.startedAt, workspace.timezone)} />
        <Info label="Detected" value={formatDateTime(incident.detectedAt, workspace.timezone)} />
        <Info label="Acknowledged" value={incident.acknowledgedAt ? formatDateTime(incident.acknowledgedAt, workspace.timezone) : "Not yet"} />
        <Info label="Resolved" value={incident.resolvedAt ? formatDateTime(incident.resolvedAt, workspace.timezone) : "Ongoing"} />
        <Info label="Duration" value={formatDuration(incident.durationSeconds)} />
        <Info label="Error type" value={incident.errorType?.replaceAll("_", " ") ?? "Unknown"} />
        <Info label="Assigned to" value={assigned?.name ?? "Unassigned"} />
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-[1.5fr_1fr]">
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Timeline</CardTitle>
              <CardDescription>Every state change and internal action, newest first.</CardDescription>
            </CardHeader>
            <CardContent>
              {(data.events.length ?? 0) === 0 ? (
                <EmptyState icon={Activity} title="No events" className="py-8" />
              ) : (
                <div className="relative space-y-0">
                  {data.events.map((event, index) => {
                    const Icon = EVENT_ICONS[event.type] ?? Activity;
                    return (
                      <div key={event.id} className="relative flex gap-3 pb-5 last:pb-0">
                        {index < data.events.length - 1 && <span className="absolute left-[13px] top-7 h-[calc(100%-16px)] w-px bg-border" />}
                        <div className="relative z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border bg-background">
                          <Icon className="h-3.5 w-3.5 text-muted-foreground" />
                        </div>
                        <div className="min-w-0 pt-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-medium capitalize">{event.type.replaceAll("_", " ")}</span>
                            {event.isPublic && <Badge variant="outline" className="text-[9px]">public</Badge>}
                            <span className="text-[10px] text-muted-foreground">{formatDateTime(event.createdAt, workspace.timezone)}</span>
                          </div>
                          <p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">{event.message}</p>
                          {event.actorLabel && <p className="mt-0.5 text-[10px] text-muted-foreground">by {event.actorLabel}</p>}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Internal notes</CardTitle>
              <CardDescription>Visible to workspace members with incident access.</CardDescription>
            </CardHeader>
            <CardContent>
              {data.permissions.manage && (
                <form onSubmit={submitNote} className="mb-4">
                  <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add investigation context, customer impact or a link…" className="min-h-[80px]" />
                  <div className="mt-2 flex justify-end">
                    <Button type="submit" size="sm" disabled={!note.trim() || busy === "note"}>
                      {busy === "note" ? <Spinner className="mr-1.5" /> : <StickyNote className="mr-1.5 h-3.5 w-3.5" />} Add note
                    </Button>
                  </div>
                </form>
              )}
              {data.notes.length === 0 ? (
                <p className="py-4 text-center text-sm text-muted-foreground">No internal notes yet.</p>
              ) : (
                <div className="divide-y">
                  {data.notes.map((item) => (
                    <div key={item.id} className="py-3">
                      <p className="whitespace-pre-wrap text-sm">{item.body}</p>
                      <p className="mt-1 text-[10px] text-muted-foreground">{item.authorName ?? "Unknown"} · {formatDateTime(item.createdAt, workspace.timezone)}</p>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader><CardTitle>Incident controls</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-1.5">
                <Label>Severity</Label>
                <Select
                  value={incident.severity}
                  disabled={!data.permissions.manage || incident.status === "resolved" || busy !== null}
                  onValueChange={(value) => act({ action: "severity", severity: value }, "severity")}
                >
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {(["p1", "p2", "p3", "p4"] as const).map((severity) => (
                      <SelectItem key={severity} value={severity}>{SEVERITY_META[severity].label} — {SEVERITY_META[severity].description}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Assignee</Label>
                <Select
                  value={incident.assignedTo ?? "unassigned"}
                  disabled={!data.permissions.manage || busy !== null}
                  onValueChange={(value) => act({ action: "assign", userId: value === "unassigned" ? null : value }, "assign")}
                >
                  <SelectTrigger><SelectValue placeholder="Unassigned" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="unassigned">Unassigned</SelectItem>
                    {data.members.map((member) => (
                      <SelectItem key={member.id} value={member.id}>{member.name} ({member.role})</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Root cause</Label>
                <Select value={currentCause} disabled={!data.permissions.manage || busy !== null} onValueChange={(value) => setRootCause(value as RootCause)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {(Object.keys(ROOT_CAUSES) as RootCause[]).map((cause) => <SelectItem key={cause} value={cause}>{ROOT_CAUSES[cause]}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Downtime classification</Label>
                <Select value={currentClass} disabled={!data.permissions.manage || busy !== null} onValueChange={(value) => setClassification(value as DowntimeClassification)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {(Object.keys(DOWNTIME_CLASSES) as DowntimeClassification[]).map((cls) => <SelectItem key={cls} value={cls}>{DOWNTIME_CLASSES[cls]}</SelectItem>)}
                  </SelectContent>
                </Select>
                <p className="text-[10px] leading-4 text-muted-foreground">Changing classification is audited and affects adjusted SLA uptime when excluded by a policy.</p>
              </div>
              <Button
                size="sm"
                variant="outline"
                className="w-full"
                disabled={!data.permissions.manage || busy !== null}
                onClick={async () => {
                  const ok = await act({ action: "root_cause", rootCause: currentCause, downtimeClassification: currentClass }, "cause");
                  if (ok) {
                    setRootCause(null);
                    setClassification(null);
                  }
                }}
              >
                {busy === "cause" ? <Spinner className="mr-1.5" /> : <Save className="mr-1.5 h-3.5 w-3.5" />} Save classification
              </Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Resolution</CardTitle></CardHeader>
            <CardContent className="space-y-3 text-sm">
              {incident.resolutionNotes ? (
                <p className="whitespace-pre-wrap text-muted-foreground">{incident.resolutionNotes}</p>
              ) : (
                <p className="text-muted-foreground">{incident.status === "resolved" ? "Resolved without notes." : "Not resolved yet."}</p>
              )}
              <div className="space-y-1.5 border-t pt-3 text-xs">
                <div className="flex justify-between"><span className="text-muted-foreground">Duration</span><span className="font-medium">{formatDuration(incident.durationSeconds)}</span></div>
                <div className="flex justify-between"><span className="text-muted-foreground">Detection</span><span className="font-medium">{formatDuration((new Date(incident.detectedAt).getTime() - new Date(incident.startedAt).getTime()) / 1000)}</span></div>
                <div className="flex justify-between"><span className="text-muted-foreground">Escalation</span><span className="font-medium">Level {incident.escalationLevel}</span></div>
              </div>
            </CardContent>
          </Card>

          {data.statusPages.length > 0 && data.permissions.manage && (
            <Card>
              <CardHeader>
                <CardTitle>Status page update</CardTitle>
                <CardDescription>Publish a customer-safe update to {data.statusPages.length} status page{data.statusPages.length === 1 ? "" : "s"}.</CardDescription>
              </CardHeader>
              <CardContent>
                <Button variant="outline" size="sm" className="w-full" onClick={() => { setUpdateTitle(incident.title); setUpdateBody(""); setUpdateOpen(true); }}>
                  <Send className="mr-1.5 h-3.5 w-3.5" /> Publish update
                </Button>
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      <Dialog open={resolveOpen} onOpenChange={setResolveOpen}>
        <DialogContent>
          <form onSubmit={resolve}>
            <DialogHeader>
              <DialogTitle>Resolve incident</DialogTitle>
              <DialogDescription>This closes the incident and records its duration. The monitor continues checking independently.</DialogDescription>
            </DialogHeader>
            <div className="mt-4 space-y-4">
              <div className="space-y-1.5">
                <Label>Resolution notes</Label>
                <Textarea value={resolveNotes} onChange={(e) => setResolveNotes(e.target.value)} placeholder="What fixed it, and what prevents recurrence?" className="min-h-[100px]" />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label>Root cause</Label>
                  <Select value={resolveCause} onValueChange={(value) => setResolveCause(value as RootCause)}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{(Object.keys(ROOT_CAUSES) as RootCause[]).map((cause) => <SelectItem key={cause} value={cause}>{ROOT_CAUSES[cause]}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label>Classification</Label>
                  <Select value={resolveClass} onValueChange={(value) => setResolveClass(value as DowntimeClassification)}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{(Object.keys(DOWNTIME_CLASSES) as DowntimeClassification[]).map((cls) => <SelectItem key={cls} value={cls}>{DOWNTIME_CLASSES[cls]}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
              </div>
            </div>
            <DialogFooter className="mt-5">
              <Button type="button" variant="outline" onClick={() => setResolveOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={busy === "resolve"}>{busy === "resolve" ? <Spinner className="mr-1.5" /> : <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" />} Resolve incident</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={updateOpen} onOpenChange={setUpdateOpen}>
        <DialogContent>
          <form onSubmit={publishUpdate}>
            <DialogHeader>
              <DialogTitle>Publish status update</DialogTitle>
              <DialogDescription>Only the summary and update text below are exposed publicly. Internal error details and targets remain private.</DialogDescription>
            </DialogHeader>
            <div className="mt-4 space-y-3">
              <div className="space-y-1.5">
                <Label>Title</Label>
                <input className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm" value={updateTitle} onChange={(e) => setUpdateTitle(e.target.value)} required />
              </div>
              <div className="space-y-1.5">
                <Label>Update</Label>
                <Textarea value={updateBody} onChange={(e) => setUpdateBody(e.target.value)} placeholder="We are investigating elevated error rates…" className="min-h-[110px]" required />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label>Stage</Label>
                  <Select value={updateStatus} onValueChange={setUpdateStatus}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="investigating">Investigating</SelectItem>
                      <SelectItem value="identified">Identified</SelectItem>
                      <SelectItem value="monitoring">Monitoring</SelectItem>
                      <SelectItem value="resolved">Resolved</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label>Status page</Label>
                  <Select value={updatePageId || "all"} onValueChange={(value) => setUpdatePageId(value === "all" ? "" : value)}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All pages with this monitor</SelectItem>
                      {data.statusPages.map((page) => <SelectItem key={page.id} value={page.id}>{page.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </div>
            <DialogFooter className="mt-5">
              <Button type="button" variant="outline" onClick={() => setUpdateOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={busy === "publish" || !updateBody.trim()}>{busy === "publish" ? <Spinner className="mr-1.5" /> : <Send className="mr-1.5 h-3.5 w-3.5" />} Publish</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <Card>
      <CardContent className="p-3.5">
        <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
        <p className="mt-1 truncate text-xs font-medium" title={value}>{value}</p>
      </CardContent>
    </Card>
  );
}

function IncidentSkeleton() {
  return (
    <div className="page-container">
      <Skeleton className="mb-4 h-4 w-36" />
      <div className="mb-6 space-y-2"><Skeleton className="h-7 w-96" /><Skeleton className="h-4 w-80" /></div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">{Array.from({ length: 7 }).map((_, i) => <Skeleton key={i} className="h-16" />)}</div>
      <div className="mt-4 grid gap-4 xl:grid-cols-[1.5fr_1fr]"><Skeleton className="h-[500px]" /><Skeleton className="h-[500px]" /></div>
    </div>
  );
}
