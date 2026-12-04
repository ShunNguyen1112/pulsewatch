"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  Activity,
  AlertTriangle,
  ArrowDownToLine,
  CheckCircle2,
  Clock3,
  FileSpreadsheet,
  FileText,
  Gauge,
  Pencil,
  Plus,
  ShieldAlert,
  Target,
  Timer,
  Trash2,
} from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { apiFetch, downloadUrl, errorMessage, usePolling } from "@/lib/client";
import { can } from "@/lib/permissions";
import { useWorkspace } from "@/components/workspace-provider";
import { cn, formatDate, formatDuration, formatMs, formatPercent } from "@/lib/utils";
import { DOWNTIME_CLASSES } from "@/lib/constants";
import type { DowntimeClassification } from "@/db/schema";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState, PageHeader } from "@/components/ui/shared";
import { Skeleton } from "@/components/ui/skeleton";
import { ConfirmDialog } from "@/components/confirm-dialog";

type Period = "24h" | "7d" | "30d" | "90d" | "day" | "week" | "month" | "prev_month" | "quarter" | "year" | "custom";

type Report = {
  range: { from: string; to: string; label: string; period: string };
  summary: {
    monitors: number;
    actualUptime: number | null;
    adjustedUptime: number | null;
    totalDowntimeSeconds: number;
    maintenanceSeconds: number;
    noDataSeconds: number;
    monitoredSeconds: number;
    incidents: number;
    mttrSeconds: number | null;
    mttdSeconds: number | null;
    mtbfSeconds: number | null;
    averageResponseMs: number | null;
    p95ResponseMs: number | null;
    slaComplianceRate: number | null;
    slaPassed: number;
    slaFailed: number;
    insufficientData: number;
  };
  monitors: Array<{
    id: string;
    name: string;
    type: string;
    status: string;
    uptimePercent: number | null;
    adjustedUptime: number | null;
    targetPercent: number | null;
    downtimeSeconds: number;
    maintenanceSeconds: number;
    noDataSeconds: number;
    monitoredSeconds: number;
    incidents: number;
    mttrSeconds: number | null;
    mttdSeconds: number | null;
    mtbfSeconds: number | null;
    averageResponseMs: number | null;
    p95ResponseMs: number | null;
    slaStatus: string | null;
    allowedDowntimeSeconds: number | null;
    remainingBudgetSeconds: number | null;
  }>;
  sla: Array<{
    monitorId: string;
    targetPercent: number;
    actualUptime: number | null;
    adjustedUptime: number | null;
    allowedDowntimeSeconds: number;
    actualDowntimeSeconds: number;
    excludedDowntimeSeconds: number;
    adjustedDowntimeSeconds: number;
    remainingBudgetSeconds: number;
    status: "passed" | "failed" | "insufficient_data";
    actualStatus: "passed" | "failed" | "insufficient_data";
    monitoredSeconds: number;
    noDataSeconds: number;
    maintenanceSeconds: number;
    incidents: number;
    policy: { id: string; name: string; targetPercent: string; period: string; excludedClassifications: DowntimeClassification[]; monitorId: string | null };
  }>;
  downtimeByClassification: Array<{ classification: string; seconds: number; incidents: number }>;
  daily: Array<{ date: string; uptime: number | null; downtimeSeconds: number; responseMs: number | null; incidents: number }>;
};

type Policy = {
  id: string;
  name: string;
  monitorId: string | null;
  monitorGroupId: string | null;
  targetPercent: string;
  period: "monthly" | "quarterly" | "yearly" | "rolling_30d";
  excludedClassifications: DowntimeClassification[];
  isActive: boolean;
  monitorName?: string | null;
  groupName?: string | null;
};

const PERIODS: Array<{ value: Period; label: string }> = [
  { value: "24h", label: "24 hours" },
  { value: "7d", label: "7 days" },
  { value: "30d", label: "30 days" },
  { value: "90d", label: "90 days" },
  { value: "day", label: "Today" },
  { value: "week", label: "This week" },
  { value: "month", label: "This month" },
  { value: "prev_month", label: "Last month" },
  { value: "quarter", label: "This quarter" },
  { value: "year", label: "This year" },
  { value: "custom", label: "Custom" },
];

const tooltipStyle = {
  background: "hsl(var(--popover))",
  border: "1px solid hsl(var(--border))",
  borderRadius: 8,
  fontSize: 12,
  color: "hsl(var(--popover-foreground))",
};

function slaBadge(status: string | null) {
  if (status === "passed") return <Badge variant="outline" className="border-emerald-200 text-emerald-700 dark:border-emerald-900 dark:text-emerald-400">Passed</Badge>;
  if (status === "failed") return <Badge variant="outline" className="border-red-200 text-red-700 dark:border-red-900 dark:text-red-400">Failed</Badge>;
  if (status === "insufficient_data") return <Badge variant="muted">Insufficient data</Badge>;
  return <Badge variant="muted">No policy</Badge>;
}

export default function ReportsPage() {
  const { role, workspace } = useWorkspace();
  const [period, setPeriod] = useState<Period>("30d");
  const [monitorId, setMonitorId] = useState("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [applied, setApplied] = useState<{ from: string; to: string } | null>(null);
  const [policyOpen, setPolicyOpen] = useState(false);
  const [editingPolicy, setEditingPolicy] = useState<Policy | null>(null);
  const [deletePolicy, setDeletePolicy] = useState<Policy | null>(null);
  const [deleting, setDeleting] = useState(false);

  const query = useMemo(() => {
    const search = new URLSearchParams({ period });
    if (monitorId !== "all") search.set("monitorId", monitorId);
    if (period === "custom" && applied) {
      search.set("from", applied.from);
      search.set("to", applied.to);
    }
    return search.toString();
  }, [period, monitorId, applied]);
  const { data, error, isLoading, mutate } = usePolling<Report>(`/api/reports?${query}`, 120_000);
  const { data: policyData, mutate: mutatePolicies } = usePolling<{ policies: Policy[] }>("/api/sla-policies", 60_000);
  const { data: monitorData } = usePolling<{ monitors: Array<{ id: string; name: string; groupId: string | null }>; groups: Array<{ id: string; name: string }> }>("/api/monitors", 120_000);

  useEffect(() => {
    if (monitorId !== "all" && policyData?.policies) {
      // no-op: monitor list is independent; kept for future drill-down
    }
  }, [monitorId, policyData]);

  async function removePolicy() {
    if (!deletePolicy) return;
    setDeleting(true);
    try {
      await apiFetch(`/api/sla-policies/${deletePolicy.id}`, { method: "DELETE" });
      toast.success("SLA policy deleted");
      setDeletePolicy(null);
      mutatePolicies();
      mutate();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setDeleting(false);
    }
  }

  function exportReport(format: "csv" | "xlsx" | "pdf") {
    downloadUrl(`/api/reports/export?${query}&format=${format}`);
  }

  if (isLoading && !data) return <ReportsSkeleton />;
  if (error && !data) {
    return (
      <div className="page-container">
        <PageHeader title="Reports" />
        <Card><EmptyState icon={Gauge} title="Report could not load" description={error.message} action={<Button onClick={() => mutate()}>Retry</Button>} /></Card>
      </div>
    );
  }
  if (!data) return null;

  const policies = policyData?.policies ?? [];
  const hasData = data.summary.monitoredSeconds > 0;

  return (
    <div className="page-container">
      <PageHeader
        title="SLA & KPI Reporting"
        description="Time-weighted availability, downtime budgets and incident response metrics. Unknown periods are never counted as uptime."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => exportReport("csv")}><ArrowDownToLine className="mr-1.5 h-3.5 w-3.5" /> CSV</Button>
            <Button variant="outline" size="sm" onClick={() => exportReport("xlsx")}><FileSpreadsheet className="mr-1.5 h-3.5 w-3.5" /> Excel</Button>
            <Button variant="outline" size="sm" onClick={() => exportReport("pdf")}><FileText className="mr-1.5 h-3.5 w-3.5" /> PDF</Button>
          </>
        }
      />

      <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <Tabs value={period} onValueChange={(value) => setPeriod(value as Period)}>
          <TabsList className="flex-wrap">
            {PERIODS.map((option) => <TabsTrigger key={option.value} value={option.value}>{option.label}</TabsTrigger>)}
          </TabsList>
        </Tabs>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={monitorId} onValueChange={setMonitorId}>
            <SelectTrigger className="h-8 w-[190px] text-xs"><SelectValue placeholder="All monitors" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All monitors</SelectItem>
              {(monitorData?.monitors ?? []).map((monitor) => <SelectItem key={monitor.id} value={monitor.id}>{monitor.name}</SelectItem>)}
            </SelectContent>
          </Select>
          {period === "custom" && (
            <>
              <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-8 w-[145px] text-xs" />
              <span className="text-xs text-muted-foreground">to</span>
              <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-8 w-[145px] text-xs" />
              <Button
                size="sm"
                variant="outline"
                disabled={!from || !to}
                onClick={() => {
                  if (new Date(to) <= new Date(from)) return toast.error("End date must be after start date");
                  setApplied({ from: new Date(`${from}T00:00:00Z`).toISOString(), to: new Date(`${to}T23:59:59Z`).toISOString() });
                }}
              >
                Apply
              </Button>
            </>
          )}
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
        <span>{data.range.label}</span>
        <span>{formatDate(data.range.from, workspace.timezone)} – {formatDate(data.range.to, workspace.timezone)}</span>
        <span>{data.summary.monitors} monitor{data.summary.monitors === 1 ? "" : "s"}</span>
        {!hasData && <span className="text-amber-600 dark:text-amber-400">No monitored time in this range — metrics are not inferred.</span>}
      </div>

      <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <Summary label="Actual uptime" value={formatPercent(data.summary.actualUptime, 3)} icon={Gauge} hint="Includes all downtime" />
        <Summary label="Adjusted uptime" value={formatPercent(data.summary.adjustedUptime, 3)} icon={Target} hint="Approved exclusions applied" />
        <Summary label="Total downtime" value={formatDuration(data.summary.totalDowntimeSeconds)} icon={Clock3} hint="Unplanned + planned" />
        <Summary label="Incidents" value={String(data.summary.incidents)} icon={AlertTriangle} hint="Started in range" />
        <Summary label="SLA compliance" value={formatPercent(data.summary.slaComplianceRate, 1)} icon={CheckCircle2} hint={`${data.summary.slaPassed} passed · ${data.summary.slaFailed} failed`} />
        <Summary label="MTTR" value={formatDuration(data.summary.mttrSeconds)} icon={Timer} hint="Mean time to recovery" />
        <Summary label="MTTD" value={formatDuration(data.summary.mttdSeconds)} icon={Activity} hint="Mean time to detect" />
        <Summary label="MTBF" value={formatDuration(data.summary.mtbfSeconds)} icon={Clock3} hint="Mean time between failures" />
        <Summary label="Average response" value={formatMs(data.summary.averageResponseMs)} icon={Timer} hint="All checks" />
        <Summary label="P95 response" value={formatMs(data.summary.p95ResponseMs)} icon={Gauge} hint="High-percentile latency" />
      </div>

      {data.summary.insufficientData > 0 && (
        <div className="mt-3 flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-300">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          {data.summary.insufficientData} SLA evaluation{data.summary.insufficientData === 1 ? "" : "s"} have insufficient monitored data and are excluded from compliance.
        </div>
      )}

      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Uptime trend</CardTitle><CardDescription>Daily time-weighted availability</CardDescription></CardHeader>
          <CardContent>
            {data.daily.length === 0 ? <ChartEmpty /> : (
              <ResponsiveContainer width="100%" height={220}>
                <AreaChart data={data.daily} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <defs><linearGradient id="reportUptime" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#16a34a" stopOpacity={0.2} /><stop offset="100%" stopColor="#16a34a" stopOpacity={0.01} /></linearGradient></defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                  <XAxis dataKey="date" tickFormatter={(v) => new Date(v).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })} axisLine={false} tickLine={false} minTickGap={30} />
                  <YAxis domain={[90, 100]} tickFormatter={(v) => `${Number(v).toFixed(1)}%`} axisLine={false} tickLine={false} width={50} />
                  <Tooltip contentStyle={tooltipStyle} formatter={(value: unknown) => [`${Number(value).toFixed(3)}%`, "Uptime"] as [string, string]} />
                  <Area type="monotone" dataKey="uptime" stroke="#16a34a" strokeWidth={2} fill="url(#reportUptime)" connectNulls={false} dot={false} />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Daily downtime</CardTitle><CardDescription>Minutes of downtime and incident count</CardDescription></CardHeader>
          <CardContent>
            {data.daily.length === 0 ? <ChartEmpty /> : (
              <ResponsiveContainer width="100%" height={220}>
                <BarChart data={data.daily} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                  <XAxis dataKey="date" tickFormatter={(v) => new Date(v).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })} axisLine={false} tickLine={false} minTickGap={30} />
                  <YAxis tickFormatter={(v) => formatDuration(Number(v))} axisLine={false} tickLine={false} width={58} />
                  <Tooltip contentStyle={tooltipStyle} formatter={(value: unknown) => [formatDuration(Number(value)), "Downtime"] as [string, string]} />
                  <Bar dataKey="downtimeSeconds" fill="#ea580c" radius={[3, 3, 0, 0]} maxBarSize={22} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-[1.6fr_1fr]">
        <Card className="min-w-0">
          <CardHeader><CardTitle>SLA policies</CardTitle><CardDescription>Actual and adjusted uptime against approved targets</CardDescription></CardHeader>
          <CardContent className="p-0">
            {data.sla.length === 0 ? (
              <EmptyState icon={Target} title="No SLA evaluations" description="Create an SLA policy for a monitor to track target, budget and exclusions." action={can(role, "sla:manage") ? <Button onClick={() => { setEditingPolicy(null); setPolicyOpen(true); }}><Plus className="mr-1.5 h-3.5 w-3.5" /> New policy</Button> : undefined} />
            ) : (
              <div className="overflow-x-auto">
                <Table className="min-w-[760px]">
                  <TableHeader><TableRow><TableHead>Policy</TableHead><TableHead>Target</TableHead><TableHead>Actual</TableHead><TableHead>Adjusted</TableHead><TableHead>Actual downtime</TableHead><TableHead>Excluded</TableHead><TableHead>Remaining budget</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {data.sla.map((sla) => (
                      <TableRow key={sla.policy.id}>
                        <TableCell className="text-xs font-medium">{sla.policy.name}</TableCell>
                        <TableCell className="text-xs">{sla.targetPercent}%</TableCell>
                        <TableCell className={cn("text-xs tabular-nums", sla.actualStatus === "failed" ? "text-red-600 dark:text-red-400" : "")}>{formatPercent(sla.actualUptime, 3)}</TableCell>
                        <TableCell className={cn("text-xs font-medium tabular-nums", sla.status === "failed" ? "text-red-600 dark:text-red-400" : sla.status === "passed" ? "text-emerald-600 dark:text-emerald-400" : "")}>{formatPercent(sla.adjustedUptime, 3)}</TableCell>
                        <TableCell className="text-xs tabular-nums">{formatDuration(sla.actualDowntimeSeconds)}</TableCell>
                        <TableCell className="text-xs tabular-nums">{formatDuration(sla.excludedDowntimeSeconds)}</TableCell>
                        <TableCell className={cn("text-xs tabular-nums", sla.remainingBudgetSeconds < 0 ? "text-red-600" : "")}>{formatDuration(sla.remainingBudgetSeconds)}</TableCell>
                        <TableCell>{slaBadge(sla.status)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Downtime classification</CardTitle><CardDescription>Where downtime came from in this range</CardDescription></CardHeader>
          <CardContent>
            {data.downtimeByClassification.length === 0 ? (
              <EmptyState icon={CheckCircle2} title="No downtime" description="No incident downtime falls in this range." className="py-8" />
            ) : (
              <div className="space-y-3">
                {data.downtimeByClassification.map((row) => (
                  <div key={row.classification}>
                    <div className="flex items-center justify-between text-xs">
                      <span>{DOWNTIME_CLASSES[row.classification as DowntimeClassification] ?? row.classification}</span>
                      <span className="tabular-nums text-muted-foreground">{formatDuration(row.seconds)} · {row.incidents} incident{row.incidents === 1 ? "" : "s"}</span>
                    </div>
                    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted">
                      <div className="h-full rounded-full bg-orange-500" style={{ width: `${Math.min(100, (row.seconds / Math.max(1, data.summary.totalDowntimeSeconds)) * 100)}%` }} />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Card className="mt-4">
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <div><CardTitle>Monitor breakdown</CardTitle><CardDescription>Per-monitor KPI and budget</CardDescription></div>
          {can(role, "sla:manage") && <Button variant="outline" size="sm" onClick={() => { setEditingPolicy(null); setPolicyOpen(true); }}><Plus className="mr-1.5 h-3.5 w-3.5" /> SLA policy</Button>}
        </CardHeader>
        <CardContent className="p-0">
          {data.monitors.length === 0 ? <EmptyState icon={Gauge} title="No monitors" description="Add monitors before generating a report." /> : (
            <div className="overflow-x-auto">
              <Table className="min-w-[1150px]">
                <TableHeader><TableRow><TableHead>Monitor</TableHead><TableHead>Actual</TableHead><TableHead>Adjusted</TableHead><TableHead>Target</TableHead><TableHead>Downtime</TableHead><TableHead>No data</TableHead><TableHead>Incidents</TableHead><TableHead>MTTR</TableHead><TableHead>MTTD</TableHead><TableHead>Avg</TableHead><TableHead>P95</TableHead><TableHead>Budget left</TableHead><TableHead>SLA</TableHead></TableRow></TableHeader>
                <TableBody>
                  {data.monitors.map((monitor) => (
                    <TableRow key={monitor.id}>
                      <TableCell className="text-xs font-medium">{monitor.name}<span className="ml-1 text-[10px] text-muted-foreground">{monitor.type}</span></TableCell>
                      <TableCell className={cn("text-xs tabular-nums", monitor.uptimePercent === null && "text-muted-foreground")}>{formatPercent(monitor.uptimePercent, 3)}</TableCell>
                      <TableCell className="text-xs tabular-nums">{formatPercent(monitor.adjustedUptime, 3)}</TableCell>
                      <TableCell className="text-xs">{monitor.targetPercent !== null ? `${monitor.targetPercent}%` : "—"}</TableCell>
                      <TableCell className="text-xs tabular-nums">{formatDuration(monitor.downtimeSeconds)}</TableCell>
                      <TableCell className="text-xs tabular-nums">{formatDuration(monitor.noDataSeconds)}</TableCell>
                      <TableCell className="text-xs tabular-nums">{monitor.incidents}</TableCell>
                      <TableCell className="text-xs">{formatDuration(monitor.mttrSeconds)}</TableCell>
                      <TableCell className="text-xs">{formatDuration(monitor.mttdSeconds)}</TableCell>
                      <TableCell className="text-xs">{formatMs(monitor.averageResponseMs)}</TableCell>
                      <TableCell className="text-xs">{formatMs(monitor.p95ResponseMs)}</TableCell>
                      <TableCell className={cn("text-xs tabular-nums", (monitor.remainingBudgetSeconds ?? 1) < 0 && "text-red-600 dark:text-red-400")}>{monitor.remainingBudgetSeconds === null ? "—" : formatDuration(monitor.remainingBudgetSeconds)}</TableCell>
                      <TableCell>{slaBadge(monitor.slaStatus)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {can(role, "sla:manage") && policies.length > 0 && (
        <Card className="mt-4">
          <CardHeader><CardTitle>Configured SLA policies</CardTitle><CardDescription>Targets, periods and excluded downtime classifications</CardDescription></CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader><TableRow><TableHead>Name</TableHead><TableHead>Scope</TableHead><TableHead>Target</TableHead><TableHead>Period</TableHead><TableHead>Exclusions</TableHead><TableHead>Active</TableHead><TableHead /></TableRow></TableHeader>
              <TableBody>
                {policies.map((policy) => (
                  <TableRow key={policy.id}>
                    <TableCell className="text-xs font-medium">{policy.name}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{policy.monitorName ?? policy.groupName ?? "—"}</TableCell>
                    <TableCell className="text-xs">{Number(policy.targetPercent)}%</TableCell>
                    <TableCell className="text-xs capitalize">{policy.period.replaceAll("_", " ")}</TableCell>
                    <TableCell className="max-w-[240px] truncate text-[11px] text-muted-foreground">{policy.excludedClassifications.map((c) => DOWNTIME_CLASSES[c]).join(", ") || "None"}</TableCell>
                    <TableCell><Badge variant={policy.isActive ? "outline" : "muted"}>{policy.isActive ? "Active" : "Paused"}</Badge></TableCell>
                    <TableCell className="text-right">
                      <Button variant="ghost" size="icon-sm" onClick={() => { setEditingPolicy(policy); setPolicyOpen(true); }}><Pencil className="h-3.5 w-3.5" /></Button>
                      <Button variant="ghost" size="icon-sm" className="text-muted-foreground hover:text-red-600" onClick={() => setDeletePolicy(policy)}><Trash2 className="h-3.5 w-3.5" /></Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      <PolicyDialog
        open={policyOpen}
        onOpenChange={(value) => { setPolicyOpen(value); if (!value) setEditingPolicy(null); }}
        policy={editingPolicy}
        monitors={monitorData?.monitors ?? []}
        groups={monitorData?.groups ?? []}
        onSaved={() => { mutatePolicies(); mutate(); }}
      />

      <ConfirmDialog
        open={Boolean(deletePolicy)}
        onOpenChange={(value) => !value && setDeletePolicy(null)}
        title={`Delete ${deletePolicy?.name ?? "SLA policy"}?`}
        description="Historical reports will no longer evaluate this target. Incident and uptime data are unaffected."
        confirmLabel="Delete policy"
        destructive
        loading={deleting}
        onConfirm={removePolicy}
      />
    </div>
  );
}

function Summary({ label, value, icon: Icon, hint }: { label: string; value: string; icon: typeof Gauge; hint: string }) {
  return (
    <Card><CardContent className="p-4"><div className="flex items-start justify-between gap-2"><p className="text-xs font-medium text-muted-foreground">{label}</p><Icon className="h-4 w-4 text-muted-foreground" /></div><p className="mt-1.5 text-xl font-semibold tracking-tight tabular-nums">{value}</p><p className="mt-0.5 text-[10px] text-muted-foreground">{hint}</p></CardContent></Card>
  );
}

function ChartEmpty() {
  return <div className="flex h-[220px] items-center justify-center text-xs text-muted-foreground">No data for this period.</div>;
}

function PolicyDialog({
  open,
  onOpenChange,
  policy,
  monitors,
  groups,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  policy: Policy | null;
  monitors: Array<{ id: string; name: string }>;
  groups: Array<{ id: string; name: string }>;
  onSaved: () => void;
}) {
  const [name, setName] = useState("");
  const [scope, setScope] = useState("monitor");
  const [targetId, setTargetId] = useState("");
  const [target, setTarget] = useState("99.9");
  const [customTarget, setCustomTarget] = useState("");
  const [period, setPeriod] = useState<Policy["period"]>("monthly");
  const [excluded, setExcluded] = useState<DowntimeClassification[]>(["planned_maintenance"]);
  const [isActive, setIsActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName(policy?.name ?? "");
    setScope(policy?.monitorId ? "monitor" : "group");
    setTargetId(policy?.monitorId ?? policy?.monitorGroupId ?? "");
    const targetValue = Number(policy?.targetPercent ?? 99.9);
    setTarget([99, 99.5, 99.9, 99.95, 99.99].includes(targetValue) ? String(targetValue) : "custom");
    setCustomTarget(String(targetValue));
    setPeriod(policy?.period ?? "monthly");
    setExcluded(policy?.excludedClassifications ?? ["planned_maintenance"]);
    setIsActive(policy?.isActive ?? true);
    setError(null);
  }, [open, policy]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      if (!targetId) throw new Error("Choose a monitor or group");
      const targetPercent = target === "custom" ? Number(customTarget) : Number(target);
      if (!Number.isFinite(targetPercent) || targetPercent < 90 || targetPercent > 100) throw new Error("Target must be between 90 and 100");
      const payload = {
        name,
        monitorId: scope === "monitor" ? targetId : null,
        monitorGroupId: scope === "group" ? targetId : null,
        targetPercent,
        period,
        excludedClassifications: excluded,
        isActive,
      };
      if (policy) await apiFetch(`/api/sla-policies/${policy.id}`, { method: "PATCH", json: payload });
      else await apiFetch("/api/sla-policies", { method: "POST", json: payload });
      toast.success(policy ? "SLA policy updated" : "SLA policy created");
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
      <DialogContent className="max-w-lg">
        <form onSubmit={submit}>
          <DialogHeader><DialogTitle>{policy ? "Edit SLA policy" : "New SLA policy"}</DialogTitle><DialogDescription>Adjusted uptime only excludes downtime classifications your team has explicitly approved.</DialogDescription></DialogHeader>
          <div className="mt-5 space-y-4">
            <div className="space-y-1.5"><Label>Name</Label><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Payments SLA" required /></div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5"><Label>Scope</Label><Select value={scope} onValueChange={(value) => { setScope(value); setTargetId(""); }}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="monitor">Monitor</SelectItem><SelectItem value="group">Monitor group</SelectItem></SelectContent></Select></div>
              <div className="space-y-1.5"><Label>{scope === "monitor" ? "Monitor" : "Group"}</Label><Select value={targetId} onValueChange={setTargetId}><SelectTrigger><SelectValue placeholder="Select…" /></SelectTrigger><SelectContent>{(scope === "monitor" ? monitors : groups).map((item) => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}</SelectContent></Select></div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Target uptime</Label>
                <Select value={target} onValueChange={setTarget}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{["99", "99.5", "99.9", "99.95", "99.99"].map((value) => <SelectItem key={value} value={value}>{value}%</SelectItem>)}<SelectItem value="custom">Custom target</SelectItem></SelectContent></Select>
                {target === "custom" && <Input type="number" step="0.001" min={90} max={100} value={customTarget} onChange={(e) => setCustomTarget(e.target.value)} className="mt-2" placeholder="99.95" />}
              </div>
              <div className="space-y-1.5"><Label>Evaluation period</Label><Select value={period} onValueChange={(value) => setPeriod(value as Policy["period"])}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="monthly">Monthly</SelectItem><SelectItem value="quarterly">Quarterly</SelectItem><SelectItem value="yearly">Yearly</SelectItem><SelectItem value="rolling_30d">Rolling 30 days</SelectItem></SelectContent></Select></div>
            </div>
            <div className="space-y-2">
              <Label>Exclude from adjusted uptime</Label>
              <div className="grid gap-1 sm:grid-cols-2">
                {(Object.keys(DOWNTIME_CLASSES) as DowntimeClassification[]).map((cls) => (
                  <label key={cls} className="flex cursor-pointer items-center gap-2 text-xs">
                    <Checkbox checked={excluded.includes(cls)} onCheckedChange={() => setExcluded((list) => list.includes(cls) ? list.filter((c) => c !== cls) : [...list, cls])} />
                    {DOWNTIME_CLASSES[cls]}
                  </label>
                ))}
              </div>
              <p className="text-[10px] text-muted-foreground">Actual uptime always shows the unadjusted value alongside adjusted uptime.</p>
            </div>
            <label className="flex items-center gap-3 rounded-md border p-3"><Checkbox checked={isActive} onCheckedChange={(checked) => setIsActive(Boolean(checked))} /><span className="text-sm">Policy is active</span></label>
            {error && <div className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">{error}</div>}
          </div>
          <DialogFooter className="mt-5"><Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button><Button type="submit" disabled={saving}>{saving ? "Saving…" : policy ? "Save changes" : "Create policy"}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ReportsSkeleton() {
  return (
    <div className="page-container">
      <div className="mb-6 flex justify-between"><div className="space-y-2"><Skeleton className="h-7 w-64" /><Skeleton className="h-4 w-96" /></div><Skeleton className="h-9 w-64" /></div>
      <Skeleton className="h-9 w-[700px] max-w-full" />
      <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">{Array.from({ length: 10 }).map((_, i) => <Skeleton key={i} className="h-20" />)}</div>
      <div className="mt-4 grid gap-4 xl:grid-cols-2"><Skeleton className="h-72" /><Skeleton className="h-72" /></div>
    </div>
  );
}


