"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  Activity,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  CirclePause,
  CirclePlay,
  Clock3,
  Download,
  ExternalLink,
  Gauge,
  Globe2,
  Pencil,
  Play,
  Plus,
  Radar,
  RefreshCw,
  ServerCrash,
  ShieldCheck,
  Siren,
  Timer,
  Trash2,
} from "lucide-react";
import {
  Area,
  AreaChart,
  Brush,
  CartesianGrid,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { apiFetch, downloadUrl, errorMessage, useApi, usePolling } from "@/lib/client";
import { can } from "@/lib/permissions";
import { useWorkspace } from "@/components/workspace-provider";
import type { MonitorDto } from "@/components/monitor-form-dialog";
import type { MonitorStats } from "@/lib/stats";
import { MonitorFormDialog } from "@/components/monitor-form-dialog";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { StatusBadge } from "@/components/status-badge";
import { EmptyState, PageHeader, Spinner } from "@/components/ui/shared";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { MONITOR_TYPES, ROOT_CAUSES } from "@/lib/constants";
import { cn, formatDateTime, formatDuration, formatMs, formatPercent, formatRelative, formatRelativeFuture } from "@/lib/utils";

type Period = "24h" | "7d" | "30d" | "90d" | "month" | "prev_month" | "custom";

type StatsResponse = {
  monitor: {
    id: string;
    name: string;
    type: string;
    currentStatus: string;
    intervalSeconds: number;
    responseTimeThresholdMs: number | null;
    sslExpiresAt: string | null;
    domainExpiresAt: string | null;
    timezone: string;
  };
  range: { key: string; label: string; from: string; to: string; granularity: string };
  stats: MonitorStats;
  chart: Array<{ time: string; responseTime: number | null; p95?: number | null; status: string; httpStatusCode?: number | null; errorType?: string | null; isEngineError?: boolean }>;
  incidents: Array<{
    id: string;
    number: number;
    title: string;
    status: string;
    severity: string;
    startedAt: string;
    detectedAt: string;
    resolvedAt: string | null;
    durationSeconds: number | null;
    rootCause: string;
    errorType: string | null;
  }>;
};

type Check = {
  id: string;
  status: string;
  checkKind: string;
  responseTimeMs: number | null;
  httpStatusCode: number | null;
  errorType: string | null;
  errorMessage: string | null;
  location: string;
  isEngineError: boolean;
  checkedAt: string;
};

type ChecksResponse = {
  checks: Check[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
};

const PERIODS: Array<{ value: Period; label: string }> = [
  { value: "24h", label: "24 hours" },
  { value: "7d", label: "7 days" },
  { value: "30d", label: "30 days" },
  { value: "90d", label: "90 days" },
  { value: "month", label: "This month" },
  { value: "prev_month", label: "Last month" },
  { value: "custom", label: "Custom" },
];

const tooltipStyle = {
  background: "hsl(var(--popover))",
  border: "1px solid hsl(var(--border))",
  borderRadius: 8,
  fontSize: 12,
  color: "hsl(var(--popover-foreground))",
  boxShadow: "0 4px 12px rgba(0,0,0,0.08)",
};

function Metric({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: "good" | "bad" | "warn" }) {
  return (
    <Card>
      <CardContent className="p-4">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        <p className={cn("mt-1.5 text-xl font-semibold tracking-tight tabular-nums", tone === "good" && "text-emerald-600 dark:text-emerald-400", tone === "bad" && "text-red-600 dark:text-red-400", tone === "warn" && "text-orange-600 dark:text-orange-400")}>
          {value}
        </p>
        {hint && <p className="mt-0.5 text-[11px] text-muted-foreground">{hint}</p>}
      </CardContent>
    </Card>
  );
}

export default function MonitorDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params.id;
  const router = useRouter();
  const { role, workspace } = useWorkspace();
  const [period, setPeriod] = useState<Period>("30d");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [customApplied, setCustomApplied] = useState<{ from: string; to: string } | null>(null);
  const [checkPage, setCheckPage] = useState(1);
  const [checkStatus, setCheckStatus] = useState("all");
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [checking, setChecking] = useState(false);

  const statsQuery = useMemo(() => {
    const search = new URLSearchParams({ period });
    if (period === "custom" && customApplied) {
      search.set("from", customApplied.from);
      search.set("to", customApplied.to);
    }
    return `/api/monitors/${id}/stats?${search.toString()}`;
  }, [id, period, customApplied]);

  const { data: statsData, error: statsError, isLoading: statsLoading, isValidating, mutate: mutateStats } =
    usePolling<StatsResponse>(statsQuery, 30_000);
  const { data: monitorData, mutate: mutateMonitor } = usePolling<{ monitor: MonitorDto }>(`/api/monitors/${id}`, 30_000);
  const { data: groupsData } = useApi<{ groups: Array<{ id: string; name: string; color: string }> }>("/api/monitor-groups");

  const range = statsData?.range;
  const checksQuery = useMemo(() => {
    if (!range) return null;
    const search = new URLSearchParams({ page: String(checkPage), pageSize: "25", from: range.from, to: range.to });
    if (checkStatus !== "all") search.set("status", checkStatus);
    return `/api/monitors/${id}/checks?${search.toString()}`;
  }, [id, range, checkPage, checkStatus]);
  const { data: checksData, isLoading: checksLoading } = usePolling<ChecksResponse>(checksQuery, 30_000);

  useEffect(() => {
    setCheckPage(1);
  }, [period, customApplied, checkStatus]);

  const monitor = monitorData?.monitor;
  const stats = statsData?.stats;

  async function manualCheck() {
    setChecking(true);
    try {
      await apiFetch(`/api/monitors/${id}/check`, { method: "POST" });
      toast.success("Check queued");
      setTimeout(() => {
        mutateStats();
        mutateMonitor();
      }, 2500);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setChecking(false);
    }
  }

  async function togglePause() {
    if (!monitor) return;
    try {
      await apiFetch(`/api/monitors/${id}/state`, {
        method: "POST",
        json: { action: monitor.isPaused ? "resume" : "pause" },
      });
      toast.success(monitor.isPaused ? "Monitor resumed" : "Monitor paused");
      mutateMonitor();
      mutateStats();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  async function remove() {
    setDeleting(true);
    try {
      await apiFetch(`/api/monitors/${id}`, { method: "DELETE" });
      toast.success("Monitor deleted");
      router.push("/monitors");
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setDeleting(false);
    }
  }

  if (statsLoading && !statsData) return <DetailSkeleton />;

  if (statsError && !statsData) {
    return (
      <div className="page-container">
        <Button variant="ghost" size="sm" asChild className="mb-4">
          <Link href="/monitors"><ArrowLeft className="mr-1.5 h-4 w-4" /> Back to monitors</Link>
        </Button>
        <Card><EmptyState icon={ServerCrash} title="Monitor could not load" description={statsError.message} action={<Button onClick={() => mutateStats()}>Retry</Button>} /></Card>
      </div>
    );
  }

  if (!statsData || !stats || !monitor) return null;

  const chart = statsData.chart.map((point) => ({ ...point, ts: new Date(point.time).getTime() }));
  const threshold = statsData.monitor.responseTimeThresholdMs;
  const statusTone = stats.uptimePercent === null ? "muted" : stats.uptimePercent >= 99.9 ? "good" : stats.uptimePercent >= 99 ? "warn" : "bad";

  return (
    <div className="page-container">
      <div className="mb-4 flex items-center gap-2 text-xs text-muted-foreground">
        <Link href="/monitors" className="inline-flex items-center gap-1 hover:text-foreground"><ArrowLeft className="h-3.5 w-3.5" /> Monitors</Link>
        <ChevronRight className="h-3 w-3" />
        <span className="truncate text-foreground">{monitor.name}</span>
      </div>

      <PageHeader
        eyebrow={
          <span className="flex items-center gap-2">
            <StatusBadge status={monitor.currentStatus} />
            <span>{MONITOR_TYPES[monitor.type as keyof typeof MONITOR_TYPES]?.label ?? monitor.type}</span>
            {monitor.tags.map((tag) => <Badge key={tag} variant="muted">{tag}</Badge>)}
          </span>
        }
        title={monitor.name}
        description={
          <span className="inline-flex items-center gap-2">
            <span className="max-w-[540px] truncate font-mono text-xs">{monitor.target}</span>
            {["http", "api", "keyword"].includes(monitor.type) && (
              <a href={monitor.target} target="_blank" rel="noreferrer" className="text-muted-foreground hover:text-foreground"><ExternalLink className="h-3.5 w-3.5" /></a>
            )}
          </span>
        }
        actions={
          <>
            <div className="hidden items-center gap-1.5 text-[11px] text-muted-foreground sm:flex">
              <span className={cn("h-1.5 w-1.5 rounded-full", isValidating ? "bg-amber-500 animate-pulse" : "bg-emerald-500")} />
              {isValidating ? "Updating" : "Live"}
            </div>
            {can(role, "monitors:check") && !monitor.isPaused && (
              <Button variant="outline" size="sm" onClick={manualCheck} disabled={checking}>
                {checking ? <Spinner className="mr-1.5" /> : <Play className="mr-1.5 h-3.5 w-3.5" />} Check now
              </Button>
            )}
            {can(role, "monitors:update") && (
              <Button variant="outline" size="sm" onClick={togglePause}>
                {monitor.isPaused ? <CirclePlay className="mr-1.5 h-3.5 w-3.5" /> : <CirclePause className="mr-1.5 h-3.5 w-3.5" />}
                {monitor.isPaused ? "Resume" : "Pause"}
              </Button>
            )}
            {can(role, "monitors:update") && (
              <Button size="sm" onClick={() => setEditOpen(true)}><Pencil className="mr-1.5 h-3.5 w-3.5" /> Edit</Button>
            )}
            {can(role, "monitors:delete") && (
              <Button variant="ghost" size="icon" onClick={() => setDeleteOpen(true)} className="text-muted-foreground hover:text-red-600"><Trash2 className="h-4 w-4" /></Button>
            )}
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
        <Metric label="Uptime" value={formatPercent(stats.uptimePercent, 3)} hint={statsData.range.label} tone={statusTone === "muted" ? undefined : statusTone} />
        <Metric label="Response now" value={formatMs(stats.responseTime.current)} hint="Latest check" />
        <Metric label="Average" value={formatMs(stats.responseTime.average)} hint={statsData.range.label} />
        <Metric label="P95" value={formatMs(stats.responseTime.p95)} hint="95th percentile" />
        <Metric label="Current uptime" value={formatDuration(stats.uptimeDurationSeconds)} hint="Since last status change" />
        <Metric label="Last checked" value={monitor.lastCheckedAt ? formatRelative(monitor.lastCheckedAt) : "Never"} hint={monitor.lastCheckedAt ? formatDateTime(monitor.lastCheckedAt, workspace.timezone) : undefined} />
        <Metric label="Next check" value={stats.nextCheckAt ? `in ${formatRelativeFuture(stats.nextCheckAt)}` : "—"} hint={`Every ${monitor.intervalSeconds < 60 ? `${monitor.intervalSeconds}s` : `${monitor.intervalSeconds / 60}m`}`} />
        <Metric label="Incidents" value={String(stats.totalIncidents)} hint={statsData.range.label} tone={stats.totalIncidents > 0 ? "warn" : undefined} />
      </div>

      {(stats.sslExpiresAt || stats.domainExpiresAt) && (
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {stats.sslExpiresAt && (
            <div className="flex items-center gap-2.5 rounded-md border bg-card px-3 py-2.5 text-sm">
              <ShieldCheck className="h-4 w-4 text-emerald-600" />
              <span className="text-muted-foreground">SSL certificate expires</span>
              <span className="ml-auto font-medium">{formatDateTime(stats.sslExpiresAt, workspace.timezone, "MMM d, yyyy")}</span>
            </div>
          )}
          {stats.domainExpiresAt && (
            <div className="flex items-center gap-2.5 rounded-md border bg-card px-3 py-2.5 text-sm">
              <Globe2 className="h-4 w-4 text-blue-600" />
              <span className="text-muted-foreground">Domain expires</span>
              <span className="ml-auto font-medium">{formatDateTime(stats.domainExpiresAt, workspace.timezone, "MMM d, yyyy")}</span>
            </div>
          )}
        </div>
      )}

      <div className="mt-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <Tabs value={period} onValueChange={(value) => setPeriod(value as Period)}>
          <TabsList className="flex-wrap">
            {PERIODS.map((option) => <TabsTrigger key={option.value} value={option.value}>{option.label}</TabsTrigger>)}
          </TabsList>
        </Tabs>
        {period === "custom" && (
          <div className="flex flex-wrap items-end gap-2">
            <div className="space-y-1">
              <label className="text-[10px] text-muted-foreground">From</label>
              <Input type="datetime-local" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} className="h-8 w-[190px] text-xs" />
            </div>
            <div className="space-y-1">
              <label className="text-[10px] text-muted-foreground">To</label>
              <Input type="datetime-local" value={customTo} onChange={(e) => setCustomTo(e.target.value)} className="h-8 w-[190px] text-xs" />
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={!customFrom || !customTo}
              onClick={() => {
                const from = new Date(customFrom);
                const to = new Date(customTo);
                if (to <= from) {
                  toast.error("End time must be after start time");
                  return;
                }
                setCustomApplied({ from: from.toISOString(), to: to.toISOString() });
              }}
            >
              Apply
            </Button>
          </div>
        )}
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-[1.5fr_1fr]">
        <Card className="min-w-0">
          <CardHeader className="flex-row items-start justify-between space-y-0">
            <div>
              <CardTitle>Response time</CardTitle>
              <CardDescription>
                {statsData.range.label} · {statsData.range.granularity === "hour" ? "hourly" : "hourly downsampled"} points
                {threshold ? ` · threshold ${formatMs(threshold)}` : ""}
              </CardDescription>
            </div>
            {stats.totalIncidents > 0 && <Badge variant="outline" className="text-muted-foreground">{stats.totalIncidents} incident{stats.totalIncidents === 1 ? "" : "s"}</Badge>}
          </CardHeader>
          <CardContent>
            {chart.length === 0 ? (
              <div className="flex h-[300px] flex-col items-center justify-center text-sm text-muted-foreground">
                <Activity className="mb-2 h-5 w-5" /> No response data for this period.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height={320}>
                <AreaChart data={chart} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="responseFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="hsl(var(--primary))" stopOpacity={0.18} />
                      <stop offset="100%" stopColor="hsl(var(--primary))" stopOpacity={0.01} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                  <XAxis
                    dataKey="ts"
                    type="number"
                    domain={["dataMin", "dataMax"]}
                    scale="time"
                    tickFormatter={(value) => new Date(value).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                    axisLine={false}
                    tickLine={false}
                    minTickGap={40}
                  />
                  <YAxis tickFormatter={(value) => formatMs(Number(value))} axisLine={false} tickLine={false} width={58} />
                  <Tooltip
                    contentStyle={tooltipStyle}
                    labelFormatter={(value) => formatDateTime(new Date(Number(value)), workspace.timezone, "MMM d, yyyy HH:mm:ss")}
                    formatter={(value: unknown, name: unknown) => [formatMs(Number(value)), name === "p95" ? "P95" : "Response"] as [string, string]}
                  />
                  {statsData.incidents.map((incident) => (
                    <ReferenceArea
                      key={incident.id}
                      x1={new Date(incident.startedAt).getTime()}
                      x2={incident.resolvedAt ? new Date(incident.resolvedAt).getTime() : new Date(statsData.range.to).getTime()}
                      fill="#dc2626"
                      fillOpacity={0.07}
                      strokeOpacity={0}
                    />
                  ))}
                  {threshold && <ReferenceLine y={threshold} stroke="#ea580c" strokeDasharray="4 4" label={{ value: "Threshold", position: "insideTopRight", fontSize: 10, fill: "#ea580c" }} />}
                  <Area type="monotone" dataKey="responseTime" stroke="hsl(var(--primary))" strokeWidth={2} fill="url(#responseFill)" dot={false} connectNulls={false} />
                  <Brush dataKey="ts" height={20} stroke="hsl(var(--border))" travellerWidth={8} tickFormatter={() => ""} />
                </AreaChart>
              </ResponsiveContainer>
            )}
            <div className="mt-3 flex flex-wrap items-center gap-4 text-[10px] text-muted-foreground">
              <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-primary" /> Response time</span>
              {threshold && <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-4 bg-orange-500" /> Slow threshold</span>}
              <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-red-500/20" /> Incident window</span>
              <span>Drag the brush to zoom.</span>
            </div>
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Performance</CardTitle>
              <CardDescription>{statsData.range.label}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              {[
                ["Average", stats.responseTime.average],
                ["Minimum", stats.responseTime.minimum],
                ["Maximum", stats.responseTime.maximum],
                ["P95", stats.responseTime.p95],
              ].map(([label, value]) => (
                <div key={String(label)} className="flex items-center justify-between">
                  <span className="text-muted-foreground">{label}</span>
                  <span className="font-medium tabular-nums">{formatMs(value as number | null)}</span>
                </div>
              ))}
              <div className="my-1 border-t" />
              <div className="flex items-center justify-between"><span className="text-muted-foreground">Checks</span><span className="font-medium tabular-nums">{stats.totalChecks.toLocaleString()}</span></div>
              <div className="flex items-center justify-between"><span className="text-muted-foreground">Monitored time</span><span className="font-medium tabular-nums">{formatDuration(stats.monitoredSeconds)}</span></div>
              <div className="flex items-center justify-between"><span className="text-muted-foreground">No-data time</span><span className="font-medium tabular-nums">{formatDuration(stats.noDataSeconds)}</span></div>
              <div className="flex items-center justify-between"><span className="text-muted-foreground">Downtime</span><span className="font-medium tabular-nums">{formatDuration(stats.actualDowntimeSeconds)}</span></div>
              <div className="flex items-center justify-between"><span className="text-muted-foreground">Maintenance</span><span className="font-medium tabular-nums">{formatDuration(stats.maintenanceSeconds)}</span></div>
              <div className="my-1 border-t" />
              <div className="flex items-center justify-between"><span className="text-muted-foreground">MTTR</span><span className="font-medium">{formatDuration(stats.mttrSeconds)}</span></div>
              <div className="flex items-center justify-between"><span className="text-muted-foreground">MTTD</span><span className="font-medium">{formatDuration(stats.mttdSeconds)}</span></div>
              <div className="flex items-center justify-between"><span className="text-muted-foreground">MTBF</span><span className="font-medium">{formatDuration(stats.mtbfSeconds)}</span></div>
              {stats.uptimePercent === null && <p className="rounded-md bg-muted px-2 py-1.5 text-[11px] text-muted-foreground">Insufficient data for this range. No uptime percentage is inferred.</p>}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Configuration</CardTitle></CardHeader>
            <CardContent className="space-y-2.5 text-sm">
              <ConfigRow label="Type" value={MONITOR_TYPES[monitor.type as keyof typeof MONITOR_TYPES]?.label ?? monitor.type} />
              <ConfigRow label="Interval" value={monitor.intervalSeconds < 60 ? `${monitor.intervalSeconds} seconds` : `${monitor.intervalSeconds / 60} minutes`} />
              <ConfigRow label="Timeout" value={formatMs(monitor.timeoutMs)} />
              <ConfigRow label="Failure threshold" value={`${monitor.failureThreshold} checks`} />
              <ConfigRow label="Recovery threshold" value={`${monitor.recoveryThreshold} checks`} />
              <ConfigRow label="Slow threshold" value={monitor.responseTimeThresholdMs ? formatMs(monitor.responseTimeThresholdMs) : "Not set"} />
              {monitor.groupName && <ConfigRow label="Group" value={monitor.groupName} />}
              {monitor.type === "heartbeat" && monitor.heartbeatToken && (
                <div className="rounded-md border bg-muted/30 p-2.5">
                  <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Heartbeat URL</p>
                  <code className="mt-1 block break-all font-mono text-[10px]">{typeof window !== "undefined" ? window.location.origin : ""}/api/heartbeat/{monitor.heartbeatToken}</code>
                </div>
              )}
              {monitor.description && <p className="border-t pt-2 text-xs leading-5 text-muted-foreground">{monitor.description}</p>}
            </CardContent>
          </Card>
        </div>
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-[1.5fr_1fr]">
        <Card className="min-w-0">
          <CardHeader className="gap-3 border-b pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle>Check history</CardTitle>
                <CardDescription>{range?.from ? `${formatDateTime(range.from, workspace.timezone)} – ${formatDateTime(range.to, workspace.timezone)}` : ""}</CardDescription>
              </div>
              <div className="flex items-center gap-2">
                <Select value={checkStatus} onValueChange={setCheckStatus}>
                  <SelectTrigger className="h-8 w-[115px] text-xs"><SelectValue placeholder="Status" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All statuses</SelectItem>
                    <SelectItem value="up">Up</SelectItem>
                    <SelectItem value="down">Down</SelectItem>
                    <SelectItem value="degraded">Degraded</SelectItem>
                    <SelectItem value="maintenance">Maintenance</SelectItem>
                    <SelectItem value="unknown">Unknown</SelectItem>
                  </SelectContent>
                </Select>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!range}
                  onClick={() => {
                    if (!range) return;
                    const search = new URLSearchParams({ from: range.from, to: range.to, format: "csv" });
                    if (checkStatus !== "all") search.set("status", checkStatus);
                    downloadUrl(`/api/monitors/${id}/checks?${search.toString()}`);
                  }}
                >
                  <Download className="mr-1.5 h-3.5 w-3.5" /> CSV
                </Button>
              </div>
            </div>
          </CardHeader>
          <CardContent className="p-0">
            {checksLoading && !checksData ? (
              <div className="space-y-2 p-4">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-9" />)}</div>
            ) : (checksData?.checks.length ?? 0) === 0 ? (
              <EmptyState icon={Clock3} title="No checks in this range" description="Run a manual check or wait for the next scheduled check." />
            ) : (
              <>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Checked at</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>HTTP</TableHead>
                      <TableHead>Response</TableHead>
                      <TableHead>Error</TableHead>
                      <TableHead>Location</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {checksData?.checks.map((check) => (
                      <TableRow key={check.id}>
                        <TableCell className="whitespace-nowrap text-xs text-muted-foreground">{formatDateTime(check.checkedAt, workspace.timezone, "MMM d, HH:mm:ss")}</TableCell>
                        <TableCell><StatusBadge status={check.status} showLabel /></TableCell>
                        <TableCell className="text-xs tabular-nums text-muted-foreground">{check.httpStatusCode ?? "—"}</TableCell>
                        <TableCell className="text-xs tabular-nums text-muted-foreground">{formatMs(check.responseTimeMs)}</TableCell>
                        <TableCell className="max-w-[210px]">
                          {check.errorType ? (
                            <div>
                              <span className="text-[11px] font-medium text-red-600 dark:text-red-400">{check.errorType}</span>
                              {check.errorMessage && <p className="truncate text-[10px] text-muted-foreground" title={check.errorMessage}>{check.errorMessage}</p>}
                            </div>
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                          {check.isEngineError && <Badge variant="muted" className="mt-1">engine error</Badge>}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">{check.location}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                <div className="flex items-center justify-between border-t px-4 py-2.5">
                  <p className="text-[11px] text-muted-foreground">
                    {checksData?.pagination.total.toLocaleString()} checks · page {checksData?.pagination.page} of {checksData?.pagination.totalPages}
                  </p>
                  <div className="flex gap-1">
                    <Button variant="outline" size="icon-sm" disabled={checkPage <= 1} onClick={() => setCheckPage((page) => page - 1)}><ChevronLeft className="h-3.5 w-3.5" /></Button>
                    <Button variant="outline" size="icon-sm" disabled={checkPage >= (checksData?.pagination.totalPages ?? 1)} onClick={() => setCheckPage((page) => page + 1)}><ChevronRight className="h-3.5 w-3.5" /></Button>
                  </div>
                </div>
              </>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Incidents</CardTitle>
            <CardDescription>Incidents overlapping this range</CardDescription>
          </CardHeader>
          <CardContent>
            {statsData.incidents.length === 0 ? (
              <EmptyState icon={Siren} title="No incidents" description="No incident overlapped this reporting range." className="py-8" />
            ) : (
              <div className="divide-y">
                {statsData.incidents.map((incident) => (
                  <Link key={incident.id} href={`/incidents/${incident.id}`} className="-mx-2 flex items-start justify-between gap-2 rounded-md px-2 py-2.5 hover:bg-muted/40">
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium">{incident.title}</p>
                      <p className="mt-0.5 text-[10px] text-muted-foreground">
                        INC-{incident.number} · {formatDateTime(incident.startedAt, workspace.timezone)} · {formatDuration(incident.durationSeconds)}
                      </p>
                    </div>
                    <Badge variant="outline" className="shrink-0 capitalize">{incident.status}</Badge>
                  </Link>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <MonitorFormDialog
        open={editOpen}
        onOpenChange={setEditOpen}
        monitor={monitor}
        groups={groupsData?.groups ?? []}
        onSaved={() => {
          mutateMonitor();
          mutateStats();
        }}
        canManageAlerts={can(role, "channels:manage")}
      />

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={`Delete ${monitor.name}?`}
        description="The monitor stops checking immediately. All incident and check history is preserved for audit and reporting."
        confirmLabel="Delete monitor"
        destructive
        loading={deleting}
        onConfirm={remove}
      />
    </div>
  );
}

function ConfigRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right font-medium">{value}</span>
    </div>
  );
}

function DetailSkeleton() {
  return (
    <div className="page-container">
      <Skeleton className="mb-4 h-4 w-40" />
      <div className="mb-6 flex justify-between">
        <div className="space-y-2"><Skeleton className="h-7 w-52" /><Skeleton className="h-4 w-72" /></div>
        <Skeleton className="h-9 w-48" />
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">{Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-20" />)}</div>
      <div className="mt-4 grid gap-4 xl:grid-cols-[1.5fr_1fr]"><Skeleton className="h-[430px]" /><Skeleton className="h-[430px]" /></div>
    </div>
  );
}
