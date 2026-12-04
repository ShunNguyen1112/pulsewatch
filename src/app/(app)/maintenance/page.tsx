"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { CalendarClock, ChevronRight, Clock3, Pencil, Plus, Trash2 } from "lucide-react";
import { apiFetch, errorMessage, usePolling } from "@/lib/client";
import { can } from "@/lib/permissions";
import { useWorkspace } from "@/components/workspace-provider";
import { TIMEZONES } from "@/lib/constants";
import { cn, formatDateTime } from "@/lib/utils";
import { fromZonedTime, formatInTimeZone } from "date-fns-tz";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input, Textarea } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState, PageHeader } from "@/components/ui/shared";
import { Skeleton } from "@/components/ui/skeleton";
import { ConfirmDialog } from "@/components/confirm-dialog";

type Monitor = { id: string; name: string };
type Window = {
  id: string;
  name: string;
  description: string | null;
  type: "once" | "recurring";
  startsAt: string;
  endsAt: string;
  timezone: string;
  rrule: string | null;
  suppressNotifications: boolean;
  isActive: boolean;
  currentlyActive: boolean;
  monitors: Monitor[];
};

type FormState = {
  name: string;
  description: string;
  type: "once" | "recurring";
  startsAt: string;
  endsAt: string;
  timezone: string;
  recurrence: "daily" | "weekly";
  monitorIds: string[];
  suppressNotifications: boolean;
  isActive: boolean;
};

function toLocalInput(iso: string, timezone: string): string {
  try {
    return formatInTimeZone(new Date(iso), timezone, "yyyy-MM-dd'T'HH:mm");
  } catch {
    return iso.slice(0, 16);
  }
}

function initialState(timezone: string): FormState {
  const start = new Date(Date.now() + 3600_000);
  const end = new Date(Date.now() + 2 * 3600_000);
  return {
    name: "",
    description: "",
    type: "once",
    startsAt: formatInTimeZone(start, timezone, "yyyy-MM-dd'T'HH:mm"),
    endsAt: formatInTimeZone(end, timezone, "yyyy-MM-dd'T'HH:mm"),
    timezone,
    recurrence: "weekly",
    monitorIds: [],
    suppressNotifications: true,
    isActive: true,
  };
}

function fromWindow(window: Window): FormState {
  return {
    name: window.name,
    description: window.description ?? "",
    type: window.type,
    startsAt: toLocalInput(window.startsAt, window.timezone),
    endsAt: toLocalInput(window.endsAt, window.timezone),
    timezone: window.timezone,
    recurrence: window.rrule?.includes("DAILY") ? "daily" : "weekly",
    monitorIds: window.monitors.map((m) => m.id),
    suppressNotifications: window.suppressNotifications,
    isActive: window.isActive,
  };
}

export default function MaintenancePage() {
  const { role, workspace } = useWorkspace();
  const { data, error, isLoading, mutate } = usePolling<{ windows: Window[] }>("/api/maintenance", 30_000);
  const { data: monitorData } = usePolling<{ monitors: Array<{ id: string; name: string }> }>("/api/monitors", 60_000);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Window | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Window | null>(null);
  const [deleting, setDeleting] = useState(false);

  const grouped = useMemo(() => {
    const now = Date.now();
    const active: Window[] = [];
    const upcoming: Window[] = [];
    const past: Window[] = [];
    for (const window of data?.windows ?? []) {
      if (window.currentlyActive) active.push(window);
      else if (new Date(window.endsAt).getTime() >= now) upcoming.push(window);
      else past.push(window);
    }
    return { active, upcoming, past };
  }, [data]);

  async function toggle(window: Window) {
    try {
      await apiFetch(`/api/maintenance/${window.id}`, {
        method: "PATCH",
        json: {
          name: window.name,
          description: window.description,
          type: window.type,
          startsAt: window.startsAt,
          endsAt: window.endsAt,
          timezone: window.timezone,
          rrule: window.rrule,
          monitorIds: window.monitors.map((m) => m.id),
          suppressNotifications: window.suppressNotifications,
          isActive: !window.isActive,
        },
      });
      toast.success(window.isActive ? "Maintenance window paused" : "Maintenance window activated");
      mutate();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  async function remove() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await apiFetch(`/api/maintenance/${deleteTarget.id}`, { method: "DELETE" });
      toast.success("Maintenance window deleted");
      setDeleteTarget(null);
      mutate();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setDeleting(false);
    }
  }

  if (isLoading && !data) return <MaintenanceSkeleton />;
  if (error && !data) {
    return (
      <div className="page-container">
        <PageHeader title="Maintenance Windows" />
        <Card><EmptyState icon={CalendarClock} title="Could not load maintenance windows" description={error.message} action={<Button onClick={() => mutate()}>Retry</Button>} /></Card>
      </div>
    );
  }

  return (
    <div className="page-container">
      <PageHeader
        title="Maintenance Windows"
        description="Plan downtime, keep checks running and suppress alert noise for affected monitors."
        actions={
          can(role, "maintenance:manage") ? (
            <Button size="sm" onClick={() => { setEditing(null); setFormOpen(true); }}>
              <Plus className="mr-1.5 h-3.5 w-3.5" /> New window
            </Button>
          ) : undefined
        }
      />

      {(data?.windows.length ?? 0) === 0 ? (
        <Card>
          <EmptyState
            icon={CalendarClock}
            title="No maintenance windows"
            description="Create a one-time or recurring window so planned work is separated from unplanned downtime in reports and SLA calculations."
            action={can(role, "maintenance:manage") ? <Button onClick={() => setFormOpen(true)}><Plus className="mr-1.5 h-3.5 w-3.5" /> Create window</Button> : undefined}
          />
        </Card>
      ) : (
        <div className="space-y-6">
          {([
            ["Active now", grouped.active, "border-blue-200 bg-blue-50/40 dark:border-blue-900 dark:bg-blue-950/20"],
            ["Upcoming", grouped.upcoming, ""],
            ["Past", grouped.past, "opacity-80"],
          ] as const).map(([label, rows, className]) =>
            rows.length > 0 ? (
              <section key={label}>
                <h2 className="mb-2 flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  {label} <span className="text-muted-foreground/60">{rows.length}</span>
                </h2>
                <div className="space-y-2">
                  {rows.map((window) => (
                    <Card key={window.id} className={cn(className)}>
                      <CardContent className="flex flex-col gap-3 p-4 lg:flex-row lg:items-start lg:justify-between">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-sm font-medium">{window.name}</h3>
                            <Badge variant={window.currentlyActive ? "default" : "outline"} className={window.currentlyActive ? "bg-blue-600" : ""}>
                              {window.currentlyActive ? "Active" : window.isActive ? (window.type === "recurring" ? "Recurring" : "Scheduled") : "Paused"}
                            </Badge>
                            {window.type === "recurring" && <Badge variant="muted">{window.rrule?.includes("DAILY") ? "Daily" : "Weekly"}</Badge>}
                            {!window.suppressNotifications && <Badge variant="outline" className="text-[10px]">notifications on</Badge>}
                          </div>
                          <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                            <Clock3 className="h-3.5 w-3.5" />
                            {formatDateTime(window.startsAt, workspace.timezone)} – {formatDateTime(window.endsAt, workspace.timezone)}
                            <span>· {window.timezone}</span>
                          </p>
                          <p className="mt-1 text-xs text-muted-foreground">
                            {window.monitors.length} monitor{window.monitors.length === 1 ? "" : "s"}: {window.monitors.map((m) => m.name).join(", ")}
                          </p>
                          {window.description && <p className="mt-1 text-xs text-muted-foreground">{window.description}</p>}
                        </div>
                        {can(role, "maintenance:manage") && (
                          <div className="flex shrink-0 items-center gap-1">
                            <Button variant="ghost" size="sm" onClick={() => toggle(window)}>{window.isActive ? "Pause" : "Activate"}</Button>
                            <Button variant="ghost" size="icon-sm" onClick={() => { setEditing(window); setFormOpen(true); }}><Pencil className="h-3.5 w-3.5" /></Button>
                            <Button variant="ghost" size="icon-sm" className="text-muted-foreground hover:text-red-600" onClick={() => setDeleteTarget(window)}><Trash2 className="h-3.5 w-3.5" /></Button>
                          </div>
                        )}
                      </CardContent>
                    </Card>
                  ))}
                </div>
              </section>
            ) : null,
          )}
        </div>
      )}

      <MaintenanceDialog
        open={formOpen}
        onOpenChange={(open) => { setFormOpen(open); if (!open) setEditing(null); }}
        window={editing}
        monitors={monitorData?.monitors ?? []}
        defaultTimezone={workspace.timezone}
        onSaved={() => mutate()}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title={`Delete ${deleteTarget?.name ?? "maintenance window"}?`}
        description="The window is removed from future alert suppression and reporting. Historical check results are unaffected."
        confirmLabel="Delete window"
        destructive
        loading={deleting}
        onConfirm={remove}
      />
    </div>
  );
}

function MaintenanceDialog({
  open,
  onOpenChange,
  window: maintenanceWindow,
  monitors,
  defaultTimezone,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  window: Window | null;
  monitors: Monitor[];
  defaultTimezone: string;
  onSaved: () => void;
}) {
  const [form, setForm] = useState<FormState>(() => initialState(defaultTimezone));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setForm(maintenanceWindow ? fromWindow(maintenanceWindow) : initialState(defaultTimezone));
    setError(null);
  }, [open, maintenanceWindow, defaultTimezone]);

  function update<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function toggleMonitor(id: string) {
    setForm((current) => ({
      ...current,
      monitorIds: current.monitorIds.includes(id) ? current.monitorIds.filter((m) => m !== id) : [...current.monitorIds, id],
    }));
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const startsAt = fromZonedTime(form.startsAt, form.timezone).toISOString();
      const endsAt = fromZonedTime(form.endsAt, form.timezone).toISOString();
      if (new Date(endsAt) <= new Date(startsAt)) throw new Error("End time must be after start time");
      if (form.monitorIds.length === 0) throw new Error("Select at least one monitor");
      const payload = {
        name: form.name,
        description: form.description || null,
        type: form.type,
        startsAt,
        endsAt,
        timezone: form.timezone,
        rrule: form.type === "recurring" ? (form.recurrence === "daily" ? "FREQ=DAILY" : "FREQ=WEEKLY") : null,
        monitorIds: form.monitorIds,
        suppressNotifications: form.suppressNotifications,
        isActive: form.isActive,
      };
      if (maintenanceWindow) await apiFetch(`/api/maintenance/${maintenanceWindow.id}`, { method: "PATCH", json: payload });
      else await apiFetch("/api/maintenance", { method: "POST", json: payload });
      toast.success(maintenanceWindow ? "Maintenance window updated" : "Maintenance window created");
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
            <DialogTitle>{maintenanceWindow ? "Edit maintenance window" : "New maintenance window"}</DialogTitle>
            <DialogDescription>
              Checks keep running. During the window, results are recorded as maintenance and alerts can be suppressed.
            </DialogDescription>
          </DialogHeader>
          <div className="mt-5 space-y-4">
            <div className="space-y-1.5">
              <Label>Name</Label>
              <Input value={form.name} onChange={(e) => update("name", e.target.value)} placeholder="Database migration" required />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Type</Label>
                <Select value={form.type} onValueChange={(value) => update("type", value as FormState["type"])}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="once">One-time</SelectItem>
                    <SelectItem value="recurring">Recurring</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {form.type === "recurring" && (
                <div className="space-y-1.5">
                  <Label>Repeats</Label>
                  <Select value={form.recurrence} onValueChange={(value) => update("recurrence", value as FormState["recurrence"])}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="daily">Daily</SelectItem>
                      <SelectItem value="weekly">Weekly (same weekday and time)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label>Start</Label>
                <Input type="datetime-local" value={form.startsAt} onChange={(e) => update("startsAt", e.target.value)} required />
              </div>
              <div className="space-y-1.5">
                <Label>End</Label>
                <Input type="datetime-local" value={form.endsAt} onChange={(e) => update("endsAt", e.target.value)} required />
              </div>
              <div className="space-y-1.5">
                <Label>Timezone</Label>
                <Select value={form.timezone} onValueChange={(value) => update("timezone", value)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {TIMEZONES.map((timezone) => <SelectItem key={timezone} value={timezone}>{timezone}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-2">
              <Label>Affected monitors</Label>
              <div className="grid max-h-[200px] gap-1 overflow-y-auto rounded-md border p-2 sm:grid-cols-2">
                {monitors.map((monitor) => (
                  <label key={monitor.id} className={cn("flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-muted/50", form.monitorIds.includes(monitor.id) && "bg-primary/5")}>
                    <Checkbox checked={form.monitorIds.includes(monitor.id)} onCheckedChange={() => toggleMonitor(monitor.id)} />
                    <span className="truncate">{monitor.name}</span>
                  </label>
                ))}
                {monitors.length === 0 && <p className="p-2 text-xs text-muted-foreground">No monitors available.</p>}
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>Description</Label>
              <Textarea value={form.description} onChange={(e) => update("description", e.target.value)} placeholder="What will change, expected impact and rollback plan." className="min-h-[80px]" />
            </div>
            <label className="flex items-center gap-3 rounded-md border p-3">
              <Switch checked={form.suppressNotifications} onCheckedChange={(checked) => update("suppressNotifications", checked)} />
              <span className="text-sm">Suppress alerts during this window</span>
            </label>
            <label className="flex items-center gap-3 rounded-md border p-3">
              <Switch checked={form.isActive} onCheckedChange={(checked) => update("isActive", checked)} />
              <span className="text-sm">Window is active</span>
            </label>
            {error && <div className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">{error}</div>}
          </div>
          <DialogFooter className="mt-5">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={saving}>{saving ? "Saving…" : maintenanceWindow ? "Save changes" : "Create window"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function MaintenanceSkeleton() {
  return (
    <div className="page-container">
      <div className="mb-6 flex justify-between"><div className="space-y-2"><Skeleton className="h-7 w-64" /><Skeleton className="h-4 w-96" /></div><Skeleton className="h-9 w-32" /></div>
      <div className="space-y-2">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-24" />)}</div>
    </div>
  );
}
