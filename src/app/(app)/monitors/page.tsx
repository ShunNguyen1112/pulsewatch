"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  ChevronRight,
  CirclePause,
  CirclePlay,
  Ellipsis,
  FolderPlus,
  Pencil,
  Play,
  Plus,
  Radar,
  Search,
  ServerCrash,
  Timer,
  Trash2,
} from "lucide-react";
import { apiFetch, errorMessage, usePolling } from "@/lib/client";
import { can } from "@/lib/permissions";
import { useWorkspace } from "@/components/workspace-provider";
import type { DailyBar } from "@/lib/history";
import type { MonitorType } from "@/db/schema";
import { cn, formatMs, formatPercent, formatRelative } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState, PageHeader } from "@/components/ui/shared";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/status-badge";
import { UptimeBars } from "@/components/uptime-bars";
import { MonitorFormDialog, type MonitorDto } from "@/components/monitor-form-dialog";
import { ConfirmDialog } from "@/components/confirm-dialog";

type MonitorRow = MonitorDto & {
  uptimePercent: number | null;
  averageResponseMs: number | null;
  downtimeSeconds: number;
  history: string;
  currentStatus: string;
};

type Group = { id: string; name: string; color: string };

export default function MonitorsPage() {
  const { role } = useWorkspace();
  const { data, error, isLoading, isValidating, mutate } = usePolling<{
    monitors: MonitorRow[];
    groups: Group[];
    total: number;
  }>("/api/monitors", 20_000);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [groupFilter, setGroupFilter] = useState("all");
  const [tagFilter, setTagFilter] = useState("all");
  const [sort, setSort] = useState("name");
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<MonitorRow | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<MonitorRow | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [groupsOpen, setGroupsOpen] = useState(false);
  const [bulkTimeoutOpen, setBulkTimeoutOpen] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("status")) setStatusFilter(params.get("status")!);
    if (params.get("new") === "1" && can(role, "monitors:create")) {
      setEditing(null);
      setFormOpen(true);
    }
  }, [role]);

  const tags = useMemo(() => [...new Set((data?.monitors ?? []).flatMap((m) => m.tags))].sort(), [data]);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = (data?.monitors ?? []).filter((monitor) => {
      if (q && !`${monitor.name} ${monitor.target} ${monitor.tags.join(" ")}`.toLowerCase().includes(q)) return false;
      if (statusFilter === "paused" ? !monitor.isPaused : statusFilter !== "all" && monitor.currentStatus !== statusFilter) return false;
      if (groupFilter !== "all" && monitor.groupId !== groupFilter) return false;
      if (tagFilter !== "all" && !monitor.tags.includes(tagFilter)) return false;
      return true;
    });
    return [...rows].sort((a, b) => {
      if (sort === "uptime") return (a.uptimePercent ?? 101) - (b.uptimePercent ?? 101);
      if (sort === "response") return (b.lastResponseTimeMs ?? -1) - (a.lastResponseTimeMs ?? -1);
      if (sort === "last") return new Date(b.lastCheckedAt ?? 0).getTime() - new Date(a.lastCheckedAt ?? 0).getTime();
      if (sort === "status") return a.currentStatus.localeCompare(b.currentStatus);
      return a.name.localeCompare(b.name);
    });
  }, [data, search, statusFilter, groupFilter, tagFilter, sort]);

  async function manualCheck(monitor: MonitorRow) {
    try {
      await apiFetch(`/api/monitors/${monitor.id}/check`, { method: "POST" });
      toast.success(`Check queued for ${monitor.name}`);
      setTimeout(() => mutate(), 2500);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  async function togglePause(monitor: MonitorRow) {
    try {
      await apiFetch(`/api/monitors/${monitor.id}/state`, {
        method: "POST",
        json: { action: monitor.isPaused ? "resume" : "pause" },
      });
      toast.success(monitor.isPaused ? "Monitor resumed" : "Monitor paused");
      mutate();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  async function remove() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await apiFetch(`/api/monitors/${deleteTarget.id}`, { method: "DELETE" });
      toast.success("Monitor deleted; incident history is preserved");
      setDeleteTarget(null);
      mutate();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setDeleting(false);
    }
  }

  if (isLoading && !data) return <MonitorsSkeleton />;

  if (error && !data) {
    return (
      <div className="page-container">
        <PageHeader title="Monitors" />
        <Card>
          <EmptyState icon={ServerCrash} title="Could not load monitors" description={error.message} action={<Button onClick={() => mutate()}>Retry</Button>} />
        </Card>
      </div>
    );
  }

  const groups = data?.groups ?? [];

  return (
    <div className="page-container">
      <PageHeader
        title="Monitors"
        description="Create, configure and operate every endpoint you depend on."
        actions={
          <>
            {can(role, "monitors:update") && (
              <>
                <Button variant="outline" size="sm" onClick={() => setBulkTimeoutOpen(true)}>
                  <Timer className="mr-1.5 h-3.5 w-3.5" /> Bulk timeout
                </Button>
                <Button variant="outline" size="sm" onClick={() => setGroupsOpen(true)}>
                  <FolderPlus className="mr-1.5 h-3.5 w-3.5" /> Groups
                </Button>
              </>
            )}
            {can(role, "monitors:create") && (
              <Button
                size="sm"
                onClick={() => {
                  setEditing(null);
                  setFormOpen(true);
                }}
              >
                <Plus className="mr-1.5 h-3.5 w-3.5" /> New monitor
              </Button>
            )}
          </>
        }
      />

      <Card>
        <div className="flex flex-col gap-3 border-b p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, URL or tag…"
              className="h-8 w-full pl-8 text-xs sm:w-[260px]"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="h-8 w-[125px] text-xs"><SelectValue placeholder="Status" /></SelectTrigger>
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
            <Select value={groupFilter} onValueChange={setGroupFilter}>
              <SelectTrigger className="h-8 w-[120px] text-xs"><SelectValue placeholder="Group" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All groups</SelectItem>
                {groups.map((group) => <SelectItem key={group.id} value={group.id}>{group.name}</SelectItem>)}
              </SelectContent>
            </Select>
            {tags.length > 0 && (
              <Select value={tagFilter} onValueChange={setTagFilter}>
                <SelectTrigger className="h-8 w-[110px] text-xs"><SelectValue placeholder="Tag" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All tags</SelectItem>
                  {tags.map((tag) => <SelectItem key={tag} value={tag}>{tag}</SelectItem>)}
                </SelectContent>
              </Select>
            )}
            <Select value={sort} onValueChange={setSort}>
              <SelectTrigger className="h-8 w-[125px] text-xs"><SelectValue placeholder="Sort" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="name">Name</SelectItem>
                <SelectItem value="status">Status</SelectItem>
                <SelectItem value="uptime">Lowest uptime</SelectItem>
                <SelectItem value="response">Slowest</SelectItem>
                <SelectItem value="last">Last checked</SelectItem>
              </SelectContent>
            </Select>
            <span className="ml-1 text-[11px] text-muted-foreground">
              {filtered.length}/{data?.monitors.length ?? 0}
            </span>
          </div>
        </div>

        <CardContent className="p-0">
          {filtered.length === 0 ? (
            <EmptyState
              icon={Radar}
              title={data?.monitors.length === 0 ? "No monitors yet" : "No matching monitors"}
              description={
                data?.monitors.length === 0
                  ? "Create your first monitor to begin collecting real uptime and response data."
                  : "Adjust the filters above to find what you need."
              }
              action={
                data?.monitors.length === 0 && can(role, "monitors:create") ? (
                  <Button onClick={() => setFormOpen(true)}><Plus className="mr-1.5 h-3.5 w-3.5" /> New monitor</Button>
                ) : undefined
              }
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1050px]">
                <thead>
                  <tr className="border-b text-left text-[10px] uppercase tracking-wide text-muted-foreground">
                    <th className="px-4 py-2 font-medium">Monitor</th>
                    <th className="px-3 py-2 font-medium">Status</th>
                    <th className="px-3 py-2 font-medium">Uptime · 30d</th>
                    <th className="px-3 py-2 font-medium">Response</th>
                    <th className="px-3 py-2 font-medium">Last checked</th>
                    <th className="px-3 py-2 font-medium">Interval</th>
                    <th className="px-3 py-2 font-medium">90-day history</th>
                    <th className="w-10 px-2 py-2" />
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((monitor) => (
                    <tr key={monitor.id} className="group border-b last:border-0 hover:bg-muted/30">
                      <td className="px-4 py-3">
                        <Link href={`/monitors/${monitor.id}`} className="block min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-sm font-medium">{monitor.name}</span>
                            {monitor.tags.slice(0, 2).map((tag) => <Badge key={tag} variant="muted" className="hidden xl:inline-flex">{tag}</Badge>)}
                            {monitor.groupName && <Badge variant="outline" className="hidden lg:inline-flex">{monitor.groupName}</Badge>}
                          </div>
                          <p className="mt-0.5 max-w-[280px] truncate text-[11px] text-muted-foreground">{monitor.target}</p>
                        </Link>
                      </td>
                      <td className="px-3 py-3"><StatusBadge status={monitor.currentStatus} /></td>
                      <td className="px-3 py-3">
                        <span className={cn("text-sm tabular-nums", monitor.uptimePercent === null ? "text-muted-foreground" : monitor.uptimePercent >= 99.9 ? "text-emerald-600 dark:text-emerald-400" : monitor.uptimePercent >= 99 ? "text-amber-600 dark:text-amber-400" : "text-red-600 dark:text-red-400")}>
                          {formatPercent(monitor.uptimePercent, 3)}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-sm tabular-nums text-muted-foreground">{formatMs(monitor.lastResponseTimeMs)}</td>
                      <td className="px-3 py-3 text-xs text-muted-foreground">{monitor.lastCheckedAt ? formatRelative(monitor.lastCheckedAt) : "Never"}</td>
                      <td className="px-3 py-3 text-xs text-muted-foreground">{monitor.intervalSeconds < 60 ? `${monitor.intervalSeconds}s` : `${monitor.intervalSeconds / 60}m`}</td>
                      <td className="w-[160px] px-3 py-3"><UptimeBars history={monitor.history} days={90} /></td>
                      <td className="px-2 py-3">
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon-sm" className="opacity-60 group-hover:opacity-100">
                              <Ellipsis className="h-4 w-4" />
                              <span className="sr-only">Monitor actions</span>
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-48">
                            <DropdownMenuItem asChild>
                              <Link href={`/monitors/${monitor.id}`} className="gap-2"><ChevronRight className="h-3.5 w-3.5" /> View details</Link>
                            </DropdownMenuItem>
                            {can(role, "monitors:check") && (
                              <DropdownMenuItem onClick={() => manualCheck(monitor)} className="gap-2"><Play className="h-3.5 w-3.5" /> Check now</DropdownMenuItem>
                            )}
                            {can(role, "monitors:update") && (
                              <DropdownMenuItem onClick={() => { setEditing(monitor); setFormOpen(true); }} className="gap-2"><Pencil className="h-3.5 w-3.5" /> Edit</DropdownMenuItem>
                            )}
                            {can(role, "monitors:update") && (
                              <DropdownMenuItem onClick={() => togglePause(monitor)} className="gap-2">
                                {monitor.isPaused ? <CirclePlay className="h-3.5 w-3.5" /> : <CirclePause className="h-3.5 w-3.5" />}
                                {monitor.isPaused ? "Resume" : "Pause"}
                              </DropdownMenuItem>
                            )}
                            {can(role, "monitors:delete") && (
                              <>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem onClick={() => setDeleteTarget(monitor)} className="gap-2 text-red-600 focus:text-red-600 dark:text-red-400">
                                  <Trash2 className="h-3.5 w-3.5" /> Delete
                                </DropdownMenuItem>
                              </>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <MonitorFormDialog
        open={formOpen}
        onOpenChange={(open) => {
          setFormOpen(open);
          if (!open) setEditing(null);
        }}
        monitor={editing}
        groups={groups}
        onSaved={() => mutate()}
        canManageAlerts={can(role, "channels:manage")}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title={`Delete ${deleteTarget?.name ?? "monitor"}?`}
        description="Checks stop immediately. Incident history, check results and audit records are preserved. This cannot be undone from the UI."
        confirmLabel="Delete monitor"
        destructive
        loading={deleting}
        onConfirm={remove}
      />

      <GroupManager open={groupsOpen} onOpenChange={setGroupsOpen} groups={groups} onChanged={() => mutate()} />
      <BulkTimeoutDialog
        open={bulkTimeoutOpen}
        onOpenChange={setBulkTimeoutOpen}
        monitorCount={data?.monitors.length ?? 0}
        onSaved={() => mutate()}
      />
    </div>
  );
}

function BulkTimeoutDialog({
  open,
  onOpenChange,
  monitorCount,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  monitorCount: number;
  onSaved: () => void;
}) {
  const [seconds, setSeconds] = useState("30");
  const [loading, setLoading] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const timeoutMs = Math.round(Number(seconds) * 1000);
    if (!Number.isFinite(timeoutMs) || timeoutMs < 1000 || timeoutMs > 120000) {
      toast.error("Timeout must be between 1 and 120 seconds");
      return;
    }
    setLoading(true);
    try {
      const result = await apiFetch<{ updated: number }>("/api/monitors/bulk-timeout", {
        method: "POST",
        json: { timeoutMs },
      });
      toast.success(`Timeout updated to ${seconds}s for ${result.updated} monitors`);
      onOpenChange(false);
      onSaved();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <form onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>Bulk update timeout</DialogTitle>
            <DialogDescription>
              Apply one request timeout to all {monitorCount} monitors in this workspace. This does not change intervals or alert thresholds.
            </DialogDescription>
          </DialogHeader>
          <div className="mt-4 space-y-2">
            <Label htmlFor="bulk-timeout">Timeout in seconds</Label>
            <Input
              id="bulk-timeout"
              type="number"
              min={1}
              max={120}
              step={1}
              value={seconds}
              onChange={(event) => setSeconds(event.target.value)}
              autoFocus
            />
            <p className="text-[11px] text-muted-foreground">
              Recommended for public websites: 20-30s. HTTP checks also retry once after a transient timeout.
            </p>
          </div>
          <DialogFooter className="mt-5">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={loading}>{loading ? "Updating..." : "Apply to all monitors"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function GroupManager({
  open,
  onOpenChange,
  groups,
  onChanged,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  groups: Group[];
  onChanged: () => void;
}) {
  const [name, setName] = useState("");
  const [color, setColor] = useState("#6b7280");
  const [loading, setLoading] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);

  async function create(event: React.FormEvent) {
    event.preventDefault();
    if (!name.trim()) return;
    setLoading(true);
    try {
      await apiFetch("/api/monitor-groups", { method: "POST", json: { name, color } });
      setName("");
      toast.success("Group created");
      onChanged();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  async function remove(id: string) {
    setRemoving(id);
    try {
      await apiFetch(`/api/monitor-groups/${id}`, { method: "DELETE" });
      toast.success("Group deleted; monitors were moved to No group");
      onChanged();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setRemoving(null);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Monitor groups</DialogTitle>
          <DialogDescription>Groups keep related services together and can be targeted by alert rules and SLA policies.</DialogDescription>
        </DialogHeader>
        <div className="divide-y rounded-md border">
          {groups.length === 0 && <p className="px-3 py-6 text-center text-sm text-muted-foreground">No groups yet.</p>}
          {groups.map((group) => (
            <div key={group.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: group.color }} />
                <span className="text-sm">{group.name}</span>
              </div>
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => remove(group.id)}
                disabled={removing === group.id}
                className="text-muted-foreground hover:text-red-600"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </div>
          ))}
        </div>
        <form onSubmit={create} className="space-y-3 border-t pt-4">
          <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
            <div className="space-y-1.5">
              <Label>New group</Label>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Production" required />
            </div>
            <div className="space-y-1.5">
              <Label>Color</Label>
              <input
                type="color"
                value={color}
                onChange={(e) => setColor(e.target.value)}
                className="h-9 w-12 cursor-pointer rounded-md border bg-background p-1"
              />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
            <Button type="submit" disabled={loading || !name.trim()}>{loading ? "Creating…" : "Add group"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function MonitorsSkeleton() {
  return (
    <div className="page-container">
      <div className="mb-6 flex items-start justify-between">
        <div className="space-y-2"><Skeleton className="h-7 w-36" /><Skeleton className="h-4 w-72" /></div>
        <Skeleton className="h-9 w-28" />
      </div>
      <Skeleton className="h-[520px]" />
    </div>
  );
}
