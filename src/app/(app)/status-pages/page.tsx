"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  Copy,
  ExternalLink,
  Globe2,
  GlobeLock,
  Pencil,
  Plus,
  Settings2,
  Trash2,
} from "lucide-react";
import { apiFetch, errorMessage, usePolling } from "@/lib/client";
import { can } from "@/lib/permissions";
import { useWorkspace } from "@/components/workspace-provider";
import { slugify } from "@/lib/utils";
import { cn } from "@/lib/utils";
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

type Monitor = { id: string; name: string; groupName: string | null };

type Page = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  visibility: "public" | "private";
  isPublished: boolean;
  logoUrl: string | null;
  brandColor: string;
  customDomain: string | null;
  hasPassword: boolean;
  monitors: Array<{ monitorId: string; displayName: string | null; groupName: string | null; sortOrder: number; monitorName: string; monitorStatus: string }>;
};

type SelectedMonitor = { monitorId: string; displayName: string; groupName: string; sortOrder: number };

export default function StatusPagesPage() {
  const { role } = useWorkspace();
  const { data, error, isLoading, mutate } = usePolling<{ pages: Page[] }>("/api/status-pages", 30_000);
  const { data: monitorData } = usePolling<{ monitors: Monitor[] }>("/api/monitors", 60_000);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Page | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Page | null>(null);
  const [deleting, setDeleting] = useState(false);

  async function remove() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await apiFetch(`/api/status-pages/${deleteTarget.id}`, { method: "DELETE" });
      toast.success("Status page deleted");
      setDeleteTarget(null);
      mutate();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setDeleting(false);
    }
  }

  if (isLoading && !data) return <StatusPagesSkeleton />;
  if (error && !data) {
    return (
      <div className="page-container">
        <PageHeader title="Status Pages" />
        <Card><EmptyState icon={Globe2} title="Could not load status pages" description={error.message} action={<Button onClick={() => mutate()}>Retry</Button>} /></Card>
      </div>
    );
  }

  return (
    <div className="page-container">
      <PageHeader
        title="Status Pages"
        description="Share a clean, customer-safe view of uptime, incidents and scheduled maintenance."
        actions={can(role, "status_pages:manage") ? <Button size="sm" onClick={() => { setEditing(null); setOpen(true); }}><Plus className="mr-1.5 h-3.5 w-3.5" /> New status page</Button> : undefined}
      />

      {(data?.pages.length ?? 0) === 0 ? (
        <Card><EmptyState icon={Globe2} title="No status pages" description="Publish a public page for customers or a private page for internal stakeholders. Technical error details are never exposed." action={can(role, "status_pages:manage") ? <Button onClick={() => setOpen(true)}><Plus className="mr-1.5 h-3.5 w-3.5" /> Create status page</Button> : undefined} /></Card>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {data?.pages.map((page) => (
            <Card key={page.id}>
              <CardContent className="p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-2.5">
                    <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-white" style={{ backgroundColor: page.brandColor }}>
                      {page.visibility === "public" ? <Globe2 className="h-4 w-4" /> : <GlobeLock className="h-4 w-4" />}
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate text-sm font-medium">{page.name}</p>
                        <Badge variant="outline" className="capitalize">{page.visibility}</Badge>
                        <Badge variant={page.isPublished ? "outline" : "muted"}>{page.isPublished ? "Published" : "Draft"}</Badge>
                      </div>
                      <p className="mt-0.5 truncate text-[11px] text-muted-foreground">/status/{page.slug}{page.customDomain ? ` · ${page.customDomain}` : ""}</p>
                      <p className="mt-1 text-[11px] text-muted-foreground">
                        {page.monitors.length} service{page.monitors.length === 1 ? "" : "s"} · {page.hasPassword ? "password protected" : "no password"}
                      </p>
                    </div>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-1 border-t pt-2">
                  <Button variant="ghost" size="sm" className="h-7 text-xs" asChild>
                    <Link href={`/status/${page.slug}`} target="_blank"><ExternalLink className="mr-1 h-3 w-3" /> {page.isPublished ? "Open" : "Preview draft"}</Link>
                  </Button>
                  <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => { navigator.clipboard?.writeText(`${window.location.origin}/status/${page.slug}`); toast.success("Link copied"); }}>
                    <Copy className="mr-1 h-3 w-3" /> Copy link
                  </Button>
                  {can(role, "status_pages:manage") && (
                    <>
                      <Button variant="ghost" size="sm" className="ml-auto h-7 px-2 text-xs" onClick={() => { setEditing(page); setOpen(true); }}><Pencil className="h-3.5 w-3.5" /></Button>
                      <Button variant="ghost" size="sm" className="h-7 px-2 text-muted-foreground hover:text-red-600" onClick={() => setDeleteTarget(page)}><Trash2 className="h-3.5 w-3.5" /></Button>
                    </>
                  )}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <StatusPageDialog
        open={open}
        onOpenChange={(value) => { setOpen(value); if (!value) setEditing(null); }}
        page={editing}
        monitors={monitorData?.monitors ?? []}
        onSaved={() => mutate()}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(value) => !value && setDeleteTarget(null)}
        title={`Delete ${deleteTarget?.name ?? "status page"}?`}
        description="The public link will stop working immediately. Monitors, incidents and delivery history are not deleted."
        confirmLabel="Delete status page"
        destructive
        loading={deleting}
        onConfirm={remove}
      />
    </div>
  );
}

function StatusPageDialog({
  open,
  onOpenChange,
  page,
  monitors,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  page: Page | null;
  monitors: Monitor[];
  onSaved: () => void;
}) {
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [description, setDescription] = useState("");
  const [visibility, setVisibility] = useState<"public" | "private">("public");
  const [isPublished, setIsPublished] = useState(false);
  const [logoUrl, setLogoUrl] = useState("");
  const [brandColor, setBrandColor] = useState("#16a34a");
  const [customDomain, setCustomDomain] = useState("");
  const [password, setPassword] = useState("");
  const [selected, setSelected] = useState<SelectedMonitor[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName(page?.name ?? "");
    setSlug(page?.slug ?? "");
    setSlugTouched(Boolean(page));
    setDescription(page?.description ?? "");
    setVisibility(page?.visibility ?? "public");
    setIsPublished(page?.isPublished ?? false);
    setLogoUrl(page?.logoUrl ?? "");
    setBrandColor(page?.brandColor ?? "#16a34a");
    setCustomDomain(page?.customDomain ?? "");
    setPassword("");
    setSelected(
      page?.monitors.map((m) => ({
        monitorId: m.monitorId,
        displayName: m.displayName ?? "",
        groupName: m.groupName ?? "",
        sortOrder: m.sortOrder,
      })) ?? [],
    );
    setError(null);
  }, [open, page]);

  const sortedMonitors = useMemo(() => [...monitors].sort((a, b) => a.name.localeCompare(b.name)), [monitors]);

  function toggleMonitor(monitorId: string) {
    setSelected((current) =>
      current.some((m) => m.monitorId === monitorId)
        ? current.filter((m) => m.monitorId !== monitorId)
        : [...current, { monitorId, displayName: "", groupName: "", sortOrder: current.length }],
    );
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const payload = {
        name,
        slug,
        description: description || null,
        visibility,
        isPublished,
        logoUrl: logoUrl || null,
        brandColor,
        customDomain: customDomain || null,
        password: password || null,
        monitors: selected.map((m, index) => ({
          monitorId: m.monitorId,
          displayName: m.displayName || null,
          groupName: m.groupName || null,
          sortOrder: index,
        })),
      };
      if (page) await apiFetch(`/api/status-pages/${page.id}`, { method: "PATCH", json: payload });
      else await apiFetch("/api/status-pages", { method: "POST", json: payload });
      toast.success(page ? "Status page updated" : "Status page created");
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
      <DialogContent className="max-h-[92vh] max-w-3xl overflow-y-auto">
        <form onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>{page ? "Edit status page" : "New status page"}</DialogTitle>
            <DialogDescription>Only service names, status, 90-day uptime and published updates are exposed. Targets, IPs, errors and credentials are never included.</DialogDescription>
          </DialogHeader>
          <div className="mt-5 space-y-5">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5"><Label>Name</Label><Input value={name} onChange={(e) => { setName(e.target.value); if (!slugTouched) setSlug(slugify(e.target.value)); }} placeholder="Acme Status" required /></div>
              <div className="space-y-1.5"><Label>URL slug</Label><Input value={slug} onChange={(e) => { setSlugTouched(true); setSlug(slugify(e.target.value)); }} placeholder="acme-status" required /><p className="text-[10px] text-muted-foreground">Public URL: /status/{slug || "…"}</p></div>
            </div>
            <div className="space-y-1.5"><Label>Description</Label><Textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Live status for Acme products and APIs." className="min-h-[65px]" /></div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="space-y-1.5"><Label>Visibility</Label><Select value={visibility} onValueChange={(value) => setVisibility(value as "public" | "private")}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="public">Public</SelectItem><SelectItem value="private">Private</SelectItem></SelectContent></Select></div>
              <div className="space-y-1.5"><Label>Brand color</Label><input type="color" value={brandColor} onChange={(e) => setBrandColor(e.target.value)} className="h-9 w-full cursor-pointer rounded-md border bg-background p-1" /></div>
              <div className="space-y-1.5"><Label>Custom domain</Label><Input value={customDomain} onChange={(e) => setCustomDomain(e.target.value)} placeholder="status.example.com" /></div>
              <div className="space-y-1.5"><Label>Password</Label><Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder={page?.hasPassword ? "Leave blank to keep" : "Optional"} /></div>
            </div>
            <div className="space-y-1.5"><Label>Logo URL</Label><Input value={logoUrl} onChange={(e) => setLogoUrl(e.target.value)} placeholder="https://example.com/logo.png" /></div>
            <label className="flex items-center gap-3 rounded-md border p-3"><Switch checked={isPublished} onCheckedChange={setIsPublished} /><span><span className="block text-sm">Published</span><span className="block text-[11px] text-muted-foreground">Draft pages are visible only to workspace members signed in.</span></span></label>
            <div className="space-y-2">
              <Label>Services</Label>
              <div className="divide-y rounded-md border">
                {sortedMonitors.length === 0 && <p className="p-4 text-sm text-muted-foreground">Create a monitor first.</p>}
                {sortedMonitors.map((monitor) => {
                  const selection = selected.find((m) => m.monitorId === monitor.id);
                  return (
                    <div key={monitor.id} className={cn("p-3", selection && "bg-primary/[0.03]")}>
                      <label className="flex cursor-pointer items-center gap-2 text-sm">
                        <Checkbox checked={Boolean(selection)} onCheckedChange={() => toggleMonitor(monitor.id)} />
                        <span className="font-medium">{monitor.name}</span>
                        {monitor.groupName && <span className="text-[10px] text-muted-foreground">{monitor.groupName}</span>}
                      </label>
                      {selection && (
                        <div className="mt-2 grid gap-2 pl-6 sm:grid-cols-2">
                          <Input value={selection.displayName} onChange={(e) => setSelected((current) => current.map((m) => m.monitorId === monitor.id ? { ...m, displayName: e.target.value } : m))} placeholder={`Display name (${monitor.name})`} className="h-7 text-xs" />
                          <Input value={selection.groupName} onChange={(e) => setSelected((current) => current.map((m) => m.monitorId === monitor.id ? { ...m, groupName: e.target.value } : m))} placeholder={monitor.groupName ?? "Service group"} className="h-7 text-xs" />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
            {error && <div className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">{error}</div>}
          </div>
          <DialogFooter className="mt-5"><Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button><Button type="submit" disabled={saving || selected.length === 0}>{saving ? "Saving…" : page ? "Save changes" : "Create status page"}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function StatusPagesSkeleton() {
  return (
    <div className="page-container">
      <div className="mb-6 flex justify-between"><div className="space-y-2"><Skeleton className="h-7 w-44" /><Skeleton className="h-4 w-96" /></div><Skeleton className="h-9 w-36" /></div>
      <div className="grid gap-3 lg:grid-cols-2">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-44" />)}</div>
    </div>
  );
}
