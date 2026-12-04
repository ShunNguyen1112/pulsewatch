"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  ChevronDown,
  Clock3,
  Gauge,
  PauseCircle,
  Plus,
  Radar,
  RefreshCw,
  Search,
  ServerCrash,
  Timer,
  WifiOff,
} from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { usePolling } from "@/lib/client";
import { formatDuration, formatMs, formatPercent, formatRelative, cn, truncate } from "@/lib/utils";
import type { MonitorStatus, MonitorType } from "@/db/schema";
import type { DailyBar } from "@/lib/history";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { StatusBadge } from "@/components/status-badge";
import { UptimeBars } from "@/components/uptime-bars";
import { EmptyState, PageHeader } from "@/components/ui/shared";
import { Skeleton } from "@/components/ui/skeleton";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { INCIDENT_STATUS_META } from "@/lib/constants";

type MonitorRow = {
  id: string;
  name: string;
  target: string;
  type: MonitorType;
  status: MonitorStatus;
  isPaused: boolean;
  intervalSeconds: number;
  lastCheckedAt: string | null;
  nextCheckAt: string | null;
  responseTimeMs: number | null;
  uptimePercent: number | null;
  averageResponseMs: number | null;
  downtimeSeconds: number;
  groupId: string | null;
  groupName: string | null;
  tags: string[];
  history: string;
};

type DashboardData = {
  workspace: { id: string; name: string; timezone: string };
  summary: {
    totalMonitors: number;
    operational: number;
    down: number;
    degraded: number;
    paused: number;
    maintenance: number;
    unknown: number;
    overallUptime: number | null;
    averageResponseMs: number | null;
    totalDowntimeSeconds: number;
    maintenanceSeconds: number;
    monitoredSeconds: number;
  };
  monitors: MonitorRow[];
  charts: {
    uptimeSeries: Array<{ date: string; uptime: number | null; responseMs: number | null; downtimeSeconds: number; checks: number }>;
    incidentsOverTime: Array<{ date: string; incidents: number }>;
    downtimeByService: Array<{ name: string; downtimeSeconds: number }>;
    availabilityByMonitor: Array<{ name: string; uptime: number | null; status: string }>;
  };
  recentIncidents: Array<{
    id: string;
    number: number;
    title: string;
    severity: string;
    status: string;
    startedAt: string;
    monitorName: string;
  }>;
  health: {
    workers: Array<{ workerId: string; kind: string; status: string; lastSeenAt: string; jobsProcessed: number; healthy: boolean }>;
    healthyWorkers: number;
    queue: { queued: number; running: number; failed: number; oldestQueuedSeconds: number | null };
  };
  updatedAt: string;
};

const tooltipStyle = {
  background: "hsl(var(--popover))",
  border: "1px solid hsl(var(--border))",
  borderRadius: 8,
  fontSize: 12,
  color: "hsl(var(--popover-foreground))",
  boxShadow: "0 4px 12px rgba(0,0,0,0.08)",
};

function shortDate(value: string) {
  const date = new Date(value);
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

function SummaryCard({
  label,
  value,
  hint,
  icon: Icon,
  tone = "default",
  href,
}: {
  label: string;
  value: string;
  hint?: string;
  icon: typeof Radar;
  tone?: "default" | "good" | "bad" | "warn" | "muted";
  href?: string;
}) {
  const iconTone = {
    default: "text-muted-foreground",
    good: "text-emerald-600 dark:text-emerald-400",
    bad: "text-red-600 dark:text-red-400",
    warn: "text-orange-600 dark:text-orange-400",
    muted: "text-muted-foreground",
  }[tone];
  const content = (
    <Card className={cn("h-full transition-colors", href && "hover:border-foreground/20")}>
      <CardContent className="p-4">
        <div className="flex items-start justify-between gap-2">
          <p className="text-xs font-medium text-muted-foreground">{label}</p>
          <Icon className={cn("h-4 w-4", iconTone)} />
        </div>
        <p className="mt-2 text-2xl font-semibold tracking-tight tabular-nums">{value}</p>
        {hint && <p className="mt-1 text-[11px] text-muted-foreground">{hint}</p>}
      </CardContent>
    </Card>
  );
  return href ? <Link href={href}>{content}</Link> : content;
}

function ChartCard({
  title,
  description,
  children,
  className,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <Card className={className}>
      <CardHeader className="pb-2">
        <CardTitle>{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent className="pt-2">{children}</CardContent>
    </Card>
  );
}

export default function DashboardPage() {
  const { data, error, isLoading, isValidating, mutate } = usePolling<DashboardData>("/api/dashboard", 15_000);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [groupFilter, setGroupFilter] = useState<string>("all");
  const [tagFilter, setTagFilter] = useState<string>("all");
  const [sort, setSort] = useState("name");

  const groups = useMemo(() => {
    const map = new Map<string, string>();
    for (const monitor of data?.monitors ?? []) {
      if (monitor.groupId && monitor.groupName) map.set(monitor.groupId, monitor.groupName);
    }
    return [...map.entries()].map(([id, name]) => ({ id, name }));
  }, [data]);
  const tags = useMemo(() => [...new Set((data?.monitors ?? []).flatMap((m) => m.tags))].sort(), [data]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = (data?.monitors ?? []).filter((monitor) => {
      if (q && !`${monitor.name} ${monitor.target} ${monitor.tags.join(" ")}`.toLowerCase().includes(q)) return false;
      if (statusFilter === "paused" ? !monitor.isPaused : statusFilter !== "all" && monitor.status !== statusFilter) return false;
      if (groupFilter !== "all" && monitor.groupId !== groupFilter) return false;
      if (tagFilter !== "all" && !monitor.tags.includes(tagFilter)) return false;
      return true;
    });
    return [...rows].sort((a, b) => {
      switch (sort) {
        case "status":
          return a.status.localeCompare(b.status);
        case "uptime":
          return (a.uptimePercent ?? 101) - (b.uptimePercent ?? 101);
        case "response":
          return (b.responseTimeMs ?? -1) - (a.responseTimeMs ?? -1);
        case "last":
          return new Date(b.lastCheckedAt ?? 0).getTime() - new Date(a.lastCheckedAt ?? 0).getTime();
        default:
          return a.name.localeCompare(b.name);
      }
    });
  }, [data, search, statusFilter, groupFilter, tagFilter, sort]);

  if (isLoading && !data) return <DashboardSkeleton />;

  if (error && !data) {
    return (
      <div className="page-container">
        <PageHeader title="Overview" description="Live operational state across your workspace." />
        <Card>
          <EmptyState
            icon={ServerCrash}
            title="Dashboard could not load"
            description={error.message || "Check your database and worker health, then try again."}
            action={<Button onClick={() => mutate()}>Retry</Button>}
          />
        </Card>
      </div>
    );
  }

  if (!data) return null;
  const { summary, charts, health } = data;
  const hasMonitors = data.monitors.length > 0;
  const systemHealthy = health.healthyWorkers > 0;

  return (
    <div className="page-container">
      <PageHeader
        title="Overview"
        description="Live operational state across every monitored service."
        actions={
          <>
            <div className="hidden items-center gap-1.5 text-[11px] text-muted-foreground sm:flex">
              <span className={cn("h-1.5 w-1.5 rounded-full", isValidating ? "bg-amber-500 animate-pulse" : "bg-emerald-500")} />
              {isValidating ? "Updating" : `Updated ${formatRelative(data.updatedAt)}`}
            </div>
            <Button variant="outline" size="sm" onClick={() => mutate()} disabled={isValidating}>
              <RefreshCw className={cn("mr-1.5 h-3.5 w-3.5", isValidating && "animate-spin")} />
              Refresh
            </Button>
            <Button size="sm" asChild>
              <Link href="/monitors?new=1">
                <Plus className="mr-1.5 h-3.5 w-3.5" /> New monitor
              </Link>
            </Button>
          </>
        }
      />

      {!systemHealthy && (
        <Alert className="mb-4 border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          <WifiOff className="h-4 w-4" />
          <AlertTitle>Monitoring worker is offline</AlertTitle>
          <AlertDescription>
            New checks are paused until a worker reconnects. Existing results remain available.{" "}
            <Link href="/settings?tab=health" className="font-medium underline underline-offset-4">
              View system health
            </Link>
          </AlertDescription>
        </Alert>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 xl:grid-cols-8">
        <SummaryCard label="Total monitors" value={String(summary.totalMonitors)} icon={Radar} hint="All active and paused" href="/monitors" />
        <SummaryCard label="Operational" value={String(summary.operational)} icon={Activity} tone="good" hint="Up" href="/monitors?status=up" />
        <SummaryCard label="Down" value={String(summary.down)} icon={ServerCrash} tone="bad" hint="Needs attention" href="/monitors?status=down" />
        <SummaryCard label="Degraded" value={String(summary.degraded)} icon={AlertTriangle} tone="warn" hint="Slow or intermittent" href="/monitors?status=degraded" />
        <SummaryCard label="Paused" value={String(summary.paused)} icon={PauseCircle} tone="muted" hint="Not checking" href="/monitors?status=paused" />
        <SummaryCard
          label="Overall uptime"
          value={formatPercent(summary.overallUptime, 2)}
          icon={Gauge}
          tone={(summary.overallUptime ?? 100) >= 99.9 ? "good" : "warn"}
          hint="Last 30 days"
        />
        <SummaryCard label="Avg response" value={formatMs(summary.averageResponseMs)} icon={Timer} hint="Last 30 days" />
        <SummaryCard
          label="Total downtime"
          value={formatDuration(summary.totalDowntimeSeconds)}
          icon={Clock3}
          tone={summary.totalDowntimeSeconds > 0 ? "warn" : "good"}
          hint="Last 30 days"
        />
      </div>

      {!hasMonitors ? (
        <Card className="mt-4">
          <EmptyState
            icon={Radar}
            title="No monitors yet"
            description="Add your first HTTP, API, DNS, TCP, SSL, domain, ping or heartbeat monitor to start collecting real uptime data."
            action={
              <Button asChild>
                <Link href="/monitors?new=1">
                  <Plus className="mr-1.5 h-3.5 w-3.5" /> Create monitor
                </Link>
              </Button>
            }
          />
        </Card>
      ) : (
        <>
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <ChartCard
              title="Uptime over time"
              description="Time-weighted availability, last 30 days"
              className="min-w-0"
            >
              {charts.uptimeSeries.length === 0 ? (
                <ChartEmpty />
              ) : (
                <ResponsiveContainer width="100%" height={240}>
                  <AreaChart data={charts.uptimeSeries} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <defs>
                      <linearGradient id="uptimeFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#16a34a" stopOpacity={0.18} />
                        <stop offset="100%" stopColor="#16a34a" stopOpacity={0.01} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                    <XAxis dataKey="date" tickFormatter={shortDate} axisLine={false} tickLine={false} minTickGap={28} />
                    <YAxis domain={[95, 100]} tickFormatter={(v) => `${Number(v).toFixed(1)}%`} axisLine={false} tickLine={false} width={50} />
                    <Tooltip
                      contentStyle={tooltipStyle}
                      labelFormatter={(value) => shortDate(String(value))}
                      formatter={(value: unknown) => [`${Number(value).toFixed(3)}%`, "Uptime"] as [string, string]}
                    />
                    <Area type="monotone" dataKey="uptime" stroke="#16a34a" strokeWidth={2} fill="url(#uptimeFill)" connectNulls={false} dot={false} />
                  </AreaChart>
                </ResponsiveContainer>
              )}
            </ChartCard>

            <ChartCard title="Average response time" description="Weighted daily average, last 30 days" className="min-w-0">
              {charts.uptimeSeries.filter((d) => d.responseMs !== null).length === 0 ? (
                <ChartEmpty />
              ) : (
                <ResponsiveContainer width="100%" height={240}>
                  <LineChart data={charts.uptimeSeries} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                    <XAxis dataKey="date" tickFormatter={shortDate} axisLine={false} tickLine={false} minTickGap={28} />
                    <YAxis tickFormatter={(v) => formatMs(Number(v))} axisLine={false} tickLine={false} width={58} />
                    <Tooltip
                      contentStyle={tooltipStyle}
                      labelFormatter={(value) => shortDate(String(value))}
                      formatter={(value: unknown) => [formatMs(Number(value)), "Avg response"] as [string, string]}
                    />
                    <Line type="monotone" dataKey="responseMs" stroke="hsl(var(--primary))" strokeWidth={2} dot={false} connectNulls />
                  </LineChart>
                </ResponsiveContainer>
              )}
            </ChartCard>

            <ChartCard title="Incidents over time" description="New incidents per day, last 30 days" className="min-w-0">
              {charts.incidentsOverTime.length === 0 ? (
                <ChartEmpty />
              ) : (
                <ResponsiveContainer width="100%" height={220}>
                  <BarChart data={charts.incidentsOverTime} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                    <XAxis dataKey="date" tickFormatter={shortDate} axisLine={false} tickLine={false} minTickGap={28} />
                    <YAxis allowDecimals={false} axisLine={false} tickLine={false} width={36} />
                    <Tooltip contentStyle={tooltipStyle} labelFormatter={(value) => shortDate(String(value))} />
                    <Bar dataKey="incidents" fill="#dc2626" radius={[3, 3, 0, 0]} maxBarSize={18} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </ChartCard>

            <ChartCard title="Downtime by service" description="Total downtime, last 30 days" className="min-w-0">
              {charts.downtimeByService.length === 0 ? (
                <ChartEmpty message="No downtime recorded in this period." />
              ) : (
                <ResponsiveContainer width="100%" height={220}>
                  <BarChart data={charts.downtimeByService} layout="vertical" margin={{ top: 4, right: 16, left: 8, bottom: 4 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" horizontal={false} />
                    <XAxis type="number" tickFormatter={(v) => formatDuration(Number(v))} axisLine={false} tickLine={false} />
                    <YAxis type="category" dataKey="name" width={120} axisLine={false} tickLine={false} tickFormatter={(v) => truncate(String(v), 18)} />
                    <Tooltip contentStyle={tooltipStyle} formatter={(value: unknown) => [formatDuration(Number(value)), "Downtime"] as [string, string]} />
                    <Bar dataKey="downtimeSeconds" fill="#ea580c" radius={[0, 3, 3, 0]} maxBarSize={16} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </ChartCard>
          </div>

          <div className="mt-4 grid gap-4 xl:grid-cols-[1.4fr_1fr]">
            <Card className="min-w-0">
              <CardHeader className="flex-row items-center justify-between space-y-0">
                <div>
                  <CardTitle>Availability by monitor</CardTitle>
                  <CardDescription>Actual uptime per monitor, last 30 days</CardDescription>
                </div>
                <Button variant="ghost" size="sm" asChild>
                  <Link href="/reports">Report <ArrowUpRight className="ml-1 h-3.5 w-3.5" /></Link>
                </Button>
              </CardHeader>
              <CardContent>
                {charts.availabilityByMonitor.length === 0 ? (
                  <ChartEmpty />
                ) : (
                  <ResponsiveContainer width="100%" height={260}>
                    <BarChart
                      data={charts.availabilityByMonitor}
                      layout="vertical"
                      margin={{ top: 4, right: 24, left: 8, bottom: 4 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" horizontal={false} />
                      <XAxis type="number" domain={[0, 100]} tickFormatter={(v) => `${Number(v).toFixed(1)}%`} axisLine={false} tickLine={false} />
                      <YAxis type="category" dataKey="name" width={130} axisLine={false} tickLine={false} tickFormatter={(v) => truncate(String(v), 20)} />
                      <Tooltip
                        contentStyle={tooltipStyle}
                        formatter={(value: unknown) => [value === null || value === undefined ? "No data" : `${Number(value).toFixed(3)}%`, "Uptime"] as [string, string]}
                      />
                      <Bar dataKey="uptime" radius={[0, 3, 3, 0]} maxBarSize={16}>
                        {charts.availabilityByMonitor.map((entry, index) => (
                          <Cell
                            key={`${entry.name}-${index}`}
                            fill={entry.uptime === null ? "#9ca3af" : entry.uptime >= 99.9 ? "#16a34a" : entry.uptime >= 99 ? "#ea580c" : "#dc2626"}
                          />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex-row items-center justify-between space-y-0">
                <div>
                  <CardTitle>Recent incidents</CardTitle>
                  <CardDescription>Latest activity across the workspace</CardDescription>
                </div>
                <Button variant="ghost" size="sm" asChild>
                  <Link href="/incidents">View all <ArrowUpRight className="ml-1 h-3.5 w-3.5" /></Link>
                </Button>
              </CardHeader>
              <CardContent>
                {data.recentIncidents.length === 0 ? (
                  <EmptyState icon={Activity} title="No incidents" description="No incidents have been recorded yet." className="py-8" />
                ) : (
                  <div className="divide-y">
                    {data.recentIncidents.map((incident) => (
                      <Link
                        key={incident.id}
                        href={`/incidents/${incident.id}`}
                        className="-mx-2 flex items-start justify-between gap-3 rounded-md px-2 py-3 transition-colors hover:bg-muted/40"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium">{incident.title}</p>
                          <p className="mt-0.5 text-[11px] text-muted-foreground">
                            INC-{incident.number} · {incident.monitorName} · {formatRelative(incident.startedAt)}
                          </p>
                        </div>
                        <Badge variant="outline" className={cn("shrink-0 capitalize", INCIDENT_STATUS_META[incident.status as keyof typeof INCIDENT_STATUS_META]?.className)}>
                          {incident.status}
                        </Badge>
                      </Link>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          <Card className="mt-4">
            <CardHeader className="gap-3 border-b pb-4">
              <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                <div>
                  <CardTitle>Monitors</CardTitle>
                  <CardDescription>
                    {filtered.length} of {data.monitors.length} monitors · 90-day history
                  </CardDescription>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Search monitors…"
                      className="h-8 w-[200px] pl-8 text-xs"
                    />
                  </div>
                  <Select value={statusFilter} onValueChange={setStatusFilter}>
                    <SelectTrigger className="h-8 w-[128px] text-xs">
                      <SelectValue placeholder="Status" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All statuses</SelectItem>
                      <SelectItem value="up">Up</SelectItem>
                      <SelectItem value="down">Down</SelectItem>
                      <SelectItem value="degraded">Degraded</SelectItem>
                      <SelectItem value="paused">Paused</SelectItem>
                      <SelectItem value="maintenance">Maintenance</SelectItem>
                      <SelectItem value="unknown">Unknown</SelectItem>
                    </SelectContent>
                  </Select>
                  {groups.length > 0 && (
                    <Select value={groupFilter} onValueChange={setGroupFilter}>
                      <SelectTrigger className="h-8 w-[130px] text-xs">
                        <SelectValue placeholder="Group" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All groups</SelectItem>
                        {groups.map((group) => (
                          <SelectItem key={group.id} value={group.id}>{group.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                  {tags.length > 0 && (
                    <Select value={tagFilter} onValueChange={setTagFilter}>
                      <SelectTrigger className="h-8 w-[120px] text-xs">
                        <SelectValue placeholder="Tag" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All tags</SelectItem>
                        {tags.map((tag) => (
                          <SelectItem key={tag} value={tag}>{tag}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                  <Select value={sort} onValueChange={setSort}>
                    <SelectTrigger className="h-8 w-[135px] text-xs">
                      <SelectValue placeholder="Sort" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="name">Name</SelectItem>
                      <SelectItem value="status">Status</SelectItem>
                      <SelectItem value="uptime">Lowest uptime</SelectItem>
                      <SelectItem value="response">Slowest</SelectItem>
                      <SelectItem value="last">Last checked</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              {filtered.length === 0 ? (
                <EmptyState icon={Search} title="No monitors match" description="Adjust your filters or create a new monitor." />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[980px]">
                    <thead>
                      <tr className="border-b text-left text-[10px] uppercase tracking-wide text-muted-foreground">
                        <th className="px-4 py-2 font-medium">Monitor</th>
                        <th className="px-3 py-2 font-medium">Status</th>
                        <th className="px-3 py-2 font-medium">Uptime · 30d</th>
                        <th className="px-3 py-2 font-medium">Response</th>
                        <th className="px-3 py-2 font-medium">Last checked</th>
                        <th className="px-3 py-2 font-medium">Interval</th>
                        <th className="px-3 py-2 font-medium">90-day history</th>
                        <th className="w-8 px-3 py-2" />
                      </tr>
                    </thead>
                    <tbody>
                      {filtered.map((monitor) => (
                        <tr key={monitor.id} className="group border-b last:border-0 hover:bg-muted/30">
                          <td className="px-4 py-3">
                            <Link href={`/monitors/${monitor.id}`} className="block min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="truncate text-sm font-medium">{monitor.name}</span>
                                {monitor.tags.slice(0, 2).map((tag) => (
                                  <Badge key={tag} variant="muted" className="hidden xl:inline-flex">{tag}</Badge>
                                ))}
                              </div>
                              <p className="mt-0.5 max-w-[260px] truncate text-[11px] text-muted-foreground">{monitor.target}</p>
                            </Link>
                          </td>
                          <td className="px-3 py-3">
                            <StatusBadge status={monitor.status} />
                          </td>
                          <td className="px-3 py-3">
                            <span
                              className={cn(
                                "text-sm tabular-nums",
                                monitor.uptimePercent === null
                                  ? "text-muted-foreground"
                                  : monitor.uptimePercent >= 99.9
                                    ? "text-emerald-600 dark:text-emerald-400"
                                    : monitor.uptimePercent >= 99
                                      ? "text-amber-600 dark:text-amber-400"
                                      : "text-red-600 dark:text-red-400",
                              )}
                            >
                              {formatPercent(monitor.uptimePercent, 3)}
                            </span>
                          </td>
                          <td className="px-3 py-3 text-sm tabular-nums text-muted-foreground">{formatMs(monitor.responseTimeMs)}</td>
                          <td className="px-3 py-3 text-xs text-muted-foreground">
                            {monitor.lastCheckedAt ? formatRelative(monitor.lastCheckedAt) : "Never"}
                          </td>
                          <td className="px-3 py-3 text-xs text-muted-foreground">
                            {monitor.intervalSeconds < 60 ? `${monitor.intervalSeconds}s` : `${monitor.intervalSeconds / 60}m`}
                          </td>
                          <td className="w-[160px] px-3 py-3">
                            <UptimeBars history={monitor.history} days={90} />
                          </td>
                          <td className="px-3 py-3">
                            <ChevronDown className="h-3.5 w-3.5 -rotate-90 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

function ChartEmpty({ message = "No data for this period yet." }: { message?: string }) {
  return (
    <div className="flex h-[220px] flex-col items-center justify-center text-center">
      <div className="mb-2 flex h-8 w-8 items-center justify-center rounded-md border bg-muted/30">
        <Activity className="h-3.5 w-3.5 text-muted-foreground" />
      </div>
      <p className="text-xs text-muted-foreground">{message}</p>
    </div>
  );
}

function DashboardSkeleton() {
  return (
    <div className="page-container">
      <div className="mb-6 flex items-start justify-between">
        <div className="space-y-2">
          <Skeleton className="h-7 w-40" />
          <Skeleton className="h-4 w-80" />
        </div>
        <Skeleton className="h-9 w-32" />
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 xl:grid-cols-8">
        {Array.from({ length: 8 }).map((_, i) => (
          <Skeleton key={i} className="h-[92px]" />
        ))}
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-[310px]" />
        ))}
      </div>
      <Skeleton className="mt-4 h-[420px]" />
    </div>
  );
}


