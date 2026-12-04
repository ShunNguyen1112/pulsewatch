"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Search,
  Siren,
  ServerCrash,
} from "lucide-react";
import { usePolling } from "@/lib/client";
import { useWorkspace } from "@/components/workspace-provider";
import { cn, formatDateTime, formatDuration, formatRelative } from "@/lib/utils";
import { DOWNTIME_CLASSES, INCIDENT_STATUS_META, ROOT_CAUSES, SEVERITY_META } from "@/lib/constants";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { EmptyState, PageHeader } from "@/components/ui/shared";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

type IncidentRow = {
  id: string;
  number: number;
  title: string;
  summary: string | null;
  status: "open" | "acknowledged" | "resolved";
  severity: "p1" | "p2" | "p3" | "p4";
  startedAt: string;
  detectedAt: string;
  acknowledgedAt: string | null;
  resolvedAt: string | null;
  durationSeconds: number | null;
  rootCause: keyof typeof ROOT_CAUSES;
  downtimeClassification: keyof typeof DOWNTIME_CLASSES;
  errorType: string | null;
  monitorId: string;
  monitorName: string;
  monitorType: string;
  monitorTarget: string;
};

type Response = {
  incidents: IncidentRow[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
  summary: { open?: number; acknowledged?: number; resolved?: number };
};

export default function IncidentsPage() {
  const { workspace } = useWorkspace();
  const [status, setStatus] = useState("all");
  const [severity, setSeverity] = useState("all");
  const [rootCause, setRootCause] = useState("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  const query = new URLSearchParams({ page: String(page), pageSize: "25" });
  if (status !== "all") query.set("status", status);
  if (severity !== "all") query.set("severity", severity);
  if (rootCause !== "all") query.set("rootCause", rootCause);
  if (search.trim()) query.set("q", search.trim());
  const { data, error, isLoading, mutate } = usePolling<Response>(`/api/incidents?${query.toString()}`, 20_000);

  useEffect(() => setPage(1), [status, severity, rootCause, search]);

  if (isLoading && !data) return <IncidentsSkeleton />;
  if (error && !data) {
    return (
      <div className="page-container">
        <PageHeader title="Incidents" />
        <Card><EmptyState icon={ServerCrash} title="Could not load incidents" description={error.message} action={<Button onClick={() => mutate()}>Retry</Button>} /></Card>
      </div>
    );
  }

  const open = data?.summary.open ?? 0;
  const acknowledged = data?.summary.acknowledged ?? 0;
  const resolved = data?.summary.resolved ?? 0;

  return (
    <div className="page-container">
      <PageHeader
        title="Incidents"
        description="Investigate, acknowledge and resolve service disruptions with a complete audit trail."
        actions={
          <>
            <Button variant="outline" size="sm" asChild>
              <a href={`/api/incidents?format=csv${status !== "all" ? `&status=${status}` : ""}`}><Download className="mr-1.5 h-3.5 w-3.5" /> Export CSV</a>
            </Button>
          </>
        }
      />

      <div className="mb-4 grid grid-cols-3 gap-3">
        <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Open</p><p className="mt-1 text-2xl font-semibold tabular-nums text-red-600 dark:text-red-400">{open}</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Acknowledged</p><p className="mt-1 text-2xl font-semibold tabular-nums text-amber-600 dark:text-amber-400">{acknowledged}</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Resolved</p><p className="mt-1 text-2xl font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">{resolved}</p></CardContent></Card>
      </div>

      <Tabs value={status} onValueChange={setStatus}>
        <TabsList>
          <TabsTrigger value="all">All</TabsTrigger>
          <TabsTrigger value="open">Open</TabsTrigger>
          <TabsTrigger value="acknowledged">Acknowledged</TabsTrigger>
          <TabsTrigger value="resolved">Resolved</TabsTrigger>
        </TabsList>
      </Tabs>

      <Card className="mt-4">
        <div className="flex flex-col gap-2 border-b p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search incidents…" className="h-8 w-full pl-8 text-xs sm:w-[260px]" />
          </div>
          <div className="flex flex-wrap gap-2">
            <Select value={severity} onValueChange={setSeverity}>
              <SelectTrigger className="h-8 w-[125px] text-xs"><SelectValue placeholder="Severity" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All severities</SelectItem>
                <SelectItem value="p1">P1 · Critical</SelectItem>
                <SelectItem value="p2">P2 · High</SelectItem>
                <SelectItem value="p3">P3 · Medium</SelectItem>
                <SelectItem value="p4">P4 · Low</SelectItem>
              </SelectContent>
            </Select>
            <Select value={rootCause} onValueChange={setRootCause}>
              <SelectTrigger className="h-8 w-[160px] text-xs"><SelectValue placeholder="Root cause" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All causes</SelectItem>
                {(Object.keys(ROOT_CAUSES) as Array<keyof typeof ROOT_CAUSES>).map((cause) => (
                  <SelectItem key={cause} value={cause}>{ROOT_CAUSES[cause]}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <CardContent className="p-0">
          {(data?.incidents.length ?? 0) === 0 ? (
            <EmptyState icon={Siren} title="No incidents" description="Incidents open automatically when a monitor fails its configured failure threshold." />
          ) : (
            <>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Incident</TableHead>
                    <TableHead>Monitor</TableHead>
                    <TableHead>Severity</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Started</TableHead>
                    <TableHead>Duration</TableHead>
                    <TableHead>Root cause</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data?.incidents.map((incident) => (
                    <TableRow key={incident.id} className="cursor-pointer">
                      <TableCell>
                        <Link href={`/incidents/${incident.id}`} className="block min-w-0">
                          <span className="text-xs font-mono text-muted-foreground">INC-{incident.number}</span>
                          <p className="max-w-[280px] truncate text-sm font-medium">{incident.title}</p>
                        </Link>
                      </TableCell>
                      <TableCell>
                        <Link href={`/monitors/${incident.monitorId}`} className="block min-w-0">
                          <p className="max-w-[190px] truncate text-xs font-medium">{incident.monitorName}</p>
                          <p className="max-w-[190px] truncate text-[10px] text-muted-foreground">{incident.monitorType}</p>
                        </Link>
                      </TableCell>
                      <TableCell><Badge className={cn("border-transparent", SEVERITY_META[incident.severity].className)}>{incident.severity.toUpperCase()}</Badge></TableCell>
                      <TableCell><Badge variant="outline" className={cn("capitalize", INCIDENT_STATUS_META[incident.status].className)}>{incident.status}</Badge></TableCell>
                      <TableCell className="whitespace-nowrap text-xs text-muted-foreground" title={formatDateTime(incident.startedAt, workspace.timezone)}>{formatRelative(incident.startedAt)}</TableCell>
                      <TableCell className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">{formatDuration(incident.durationSeconds)}</TableCell>
                      <TableCell className="max-w-[150px] truncate text-xs text-muted-foreground">{ROOT_CAUSES[incident.rootCause]}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <div className="flex items-center justify-between border-t px-4 py-2.5">
                <p className="text-[11px] text-muted-foreground">
                  {data?.pagination.total.toLocaleString()} incidents · page {data?.pagination.page} of {data?.pagination.totalPages}
                </p>
                <div className="flex gap-1">
                  <Button variant="outline" size="icon-sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}><ChevronLeft className="h-3.5 w-3.5" /></Button>
                  <Button variant="outline" size="icon-sm" disabled={page >= (data?.pagination.totalPages ?? 1)} onClick={() => setPage((p) => p + 1)}><ChevronRight className="h-3.5 w-3.5" /></Button>
                </div>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function IncidentsSkeleton() {
  return (
    <div className="page-container">
      <div className="mb-6 flex justify-between"><div className="space-y-2"><Skeleton className="h-7 w-36" /><Skeleton className="h-4 w-80" /></div><Skeleton className="h-9 w-28" /></div>
      <div className="mb-4 grid grid-cols-3 gap-3">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-20" />)}</div>
      <Skeleton className="h-[460px]" />
    </div>
  );
}
