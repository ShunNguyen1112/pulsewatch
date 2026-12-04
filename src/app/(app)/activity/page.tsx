"use client";

import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, ScrollText, Search, ShieldCheck } from "lucide-react";
import { usePolling } from "@/lib/client";
import { useWorkspace } from "@/components/workspace-provider";
import { formatDateTime } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState, PageHeader } from "@/components/ui/shared";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

type Log = {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  actorType: string;
  actorLabel: string | null;
  actorName: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  metadata: Record<string, unknown>;
  ip: string | null;
  createdAt: string;
};

export default function ActivityPage() {
  const { workspace } = useWorkspace();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [entityType, setEntityType] = useState("all");
  const [selected, setSelected] = useState<Log | null>(null);

  const query = new URLSearchParams({ page: String(page), pageSize: "30" });
  if (search.trim()) query.set("q", search.trim());
  if (entityType !== "all") query.set("entityType", entityType);
  const { data, error, isLoading, mutate } = usePolling<{ logs: Log[]; pagination: { page: number; totalPages: number; total: number } }>(`/api/activity?${query.toString()}`, 30_000);

  useEffect(() => setPage(1), [search, entityType]);

  if (isLoading && !data) return <ActivitySkeleton />;
  if (error && !data) {
    return (
      <div className="page-container">
        <PageHeader title="Activity Logs" />
        <Card><EmptyState icon={ScrollText} title="Could not load audit logs" description={error.message} action={<Button onClick={() => mutate()}>Retry</Button>} /></Card>
      </div>
    );
  }

  return (
    <div className="page-container">
      <PageHeader
        title="Activity Logs"
        description="An immutable audit trail of workspace configuration, permissions, downtime classification and exports."
        actions={<Badge variant="outline" className="gap-1.5"><ShieldCheck className="h-3.5 w-3.5" /> Audit enabled</Badge>}
      />
      <Card>
        <div className="flex flex-col gap-2 border-b p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search action or entity…" className="h-8 w-full pl-8 text-xs sm:w-[280px]" />
          </div>
          <Select value={entityType} onValueChange={setEntityType}>
            <SelectTrigger className="h-8 w-[160px] text-xs"><SelectValue placeholder="Entity type" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All entities</SelectItem>
              {["monitor", "incident", "workspace", "workspace_member", "alert_channel", "alert_rule", "maintenance_window", "status_page", "sla_policy", "api_key", "report", "user", "monitor_group"].map((type) => (
                <SelectItem key={type} value={type}>{type.replaceAll("_", " ")}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <CardContent className="p-0">
          {(data?.logs.length ?? 0) === 0 ? (
            <EmptyState icon={ScrollText} title="No audit events" description="Workspace changes will appear here." />
          ) : (
            <>
              <Table>
                <TableHeader><TableRow><TableHead>Time</TableHead><TableHead>Actor</TableHead><TableHead>Action</TableHead><TableHead>Entity</TableHead><TableHead>IP</TableHead></TableRow></TableHeader>
                <TableBody>
                  {data?.logs.map((log) => (
                    <TableRow key={log.id} className="cursor-pointer" onClick={() => setSelected(log)}>
                      <TableCell className="whitespace-nowrap text-xs text-muted-foreground">{formatDateTime(log.createdAt, workspace.timezone)}</TableCell>
                      <TableCell className="text-xs">
                        <span className="font-medium">{log.actorName ?? log.actorLabel ?? "System"}</span>
                        <span className="ml-1 text-[10px] text-muted-foreground">({log.actorType})</span>
                      </TableCell>
                      <TableCell><Badge variant="outline" className="font-mono text-[10px]">{log.action}</Badge></TableCell>
                      <TableCell className="max-w-[220px] truncate text-xs text-muted-foreground">{log.entityType}{log.entityId ? ` · ${log.entityId.slice(0, 8)}` : ""}</TableCell>
                      <TableCell className="text-[11px] text-muted-foreground">{log.ip ?? "—"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <div className="flex items-center justify-between border-t px-4 py-2.5">
                <p className="text-[11px] text-muted-foreground">{data?.pagination.total.toLocaleString()} events · page {data?.pagination.page} of {data?.pagination.totalPages}</p>
                <div className="flex gap-1">
                  <Button variant="outline" size="icon-sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}><ChevronLeft className="h-3.5 w-3.5" /></Button>
                  <Button variant="outline" size="icon-sm" disabled={page >= (data?.pagination.totalPages ?? 1)} onClick={() => setPage((p) => p + 1)}><ChevronRight className="h-3.5 w-3.5" /></Button>
                </div>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <Dialog open={Boolean(selected)} onOpenChange={(open) => !open && setSelected(null)}>
        <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{selected?.action}</DialogTitle>
            <DialogDescription>{selected ? `${formatDateTime(selected.createdAt, workspace.timezone)} · ${selected.actorName ?? selected.actorLabel ?? "System"}` : ""}</DialogDescription>
          </DialogHeader>
          {selected && (
            <div className="space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <Info label="Entity" value={`${selected.entityType}${selected.entityId ? ` · ${selected.entityId}` : ""}`} />
                <Info label="IP" value={selected.ip ?? "—"} />
              </div>
              {selected.before && (
                <div>
                  <p className="mb-1 font-medium">Before</p>
                  <pre className="max-h-48 overflow-auto rounded-md bg-muted p-3 font-mono text-[10px]">{JSON.stringify(selected.before, null, 2)}</pre>
                </div>
              )}
              {selected.after && (
                <div>
                  <p className="mb-1 font-medium">After</p>
                  <pre className={cn("max-h-48 overflow-auto rounded-md p-3 font-mono text-[10px]", "bg-muted")}>{JSON.stringify(selected.after, null, 2)}</pre>
                </div>
              )}
              {Object.keys(selected.metadata ?? {}).length > 0 && (
                <div>
                  <p className="mb-1 font-medium">Metadata</p>
                  <pre className="max-h-48 overflow-auto rounded-md bg-muted p-3 font-mono text-[10px]">{JSON.stringify(selected.metadata, null, 2)}</pre>
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return <div><p className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</p><p className="mt-0.5 break-all text-xs">{value}</p></div>;
}

function ActivitySkeleton() {
  return (
    <div className="page-container">
      <div className="mb-6 space-y-2"><Skeleton className="h-7 w-44" /><Skeleton className="h-4 w-96" /></div>
      <Skeleton className="h-[520px]" />
    </div>
  );
}
