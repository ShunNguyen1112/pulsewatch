"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { signOut } from "next-auth/react";
import {
  Bell,
  Building2,
  Check,
  ChevronDown,
  CircleHelp,
  LogOut,
  Menu,
  Plus,
  Search,
  Settings,
  UserRound,
} from "lucide-react";
import { useApi } from "@/lib/client";
import { cn, formatRelative, initials } from "@/lib/utils";
import { useWorkspace } from "@/components/workspace-provider";
import { SidebarContent } from "@/components/sidebar";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { toast } from "sonner";

type InAppNotification = {
  id: string;
  title: string;
  body: string;
  level: string;
  incidentId: string | null;
  readAt: string | null;
  createdAt: string;
};

type NotificationsResponse = { notifications: InAppNotification[]; unreadCount: number };

type MonitorSearchItem = { id: string; name: string; target: string; currentStatus: string };

const PAGES = [
  { label: "Overview", href: "/dashboard" },
  { label: "Monitors", href: "/monitors" },
  { label: "Incidents", href: "/incidents" },
  { label: "Status Pages", href: "/status-pages" },
  { label: "Maintenance Windows", href: "/maintenance" },
  { label: "Alert Channels", href: "/alerts" },
  { label: "Reports", href: "/reports" },
  { label: "Activity Logs", href: "/activity" },
  { label: "Settings", href: "/settings" },
];

export function AppShell({
  children,
  openIncidents,
}: {
  children: React.ReactNode;
  openIncidents: number;
}) {
  const { user, workspace, workspaces, role } = useWorkspace();
  const pathname = usePathname();
  const router = useRouter();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [newWorkspace, setNewWorkspace] = useState("");
  const [creating, setCreating] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);

  useEffect(() => {
    setCollapsed(window.localStorage.getItem("pw_sidebar_collapsed") === "1");
  }, []);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  function toggleCollapsed() {
    setCollapsed((value) => {
      window.localStorage.setItem("pw_sidebar_collapsed", value ? "0" : "1");
      return !value;
    });
  }

  async function createWorkspace(event: React.FormEvent) {
    event.preventDefault();
    if (!newWorkspace.trim()) return;
    setCreating(true);
    try {
      const data = await fetch("/api/workspaces", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: newWorkspace.trim() }),
      }).then(async (r) => {
        const json = await r.json();
        if (!r.ok) throw new Error(json.error ?? "Unable to create workspace");
        return json;
      });
      await fetch("/api/workspaces/switch", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ workspaceId: data.workspace.id }),
      });
      toast.success(`Workspace “${data.workspace.name}” created`);
      setCreateOpen(false);
      setNewWorkspace("");
      router.refresh();
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setCreating(false);
    }
  }

  async function switchWorkspace(workspaceId: string) {
    if (workspaceId === workspace.id) return;
    await fetch("/api/workspaces/switch", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId }),
    });
    router.refresh();
  }

  return (
    <div className="flex min-h-screen bg-background">
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-30 hidden border-r bg-sidebar text-sidebar-foreground transition-[width] duration-150 lg:block",
          collapsed ? "w-[60px]" : "w-[232px]",
        )}
      >
        <SidebarContent collapsed={collapsed} onToggle={toggleCollapsed} openIncidents={openIncidents} />
      </aside>

      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent side="left" className="w-[232px] p-0">
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <SidebarContent
            openIncidents={openIncidents}
            onNavigate={() => setMobileOpen(false)}
          />
        </SheetContent>
      </Sheet>

      <div className={cn("flex min-h-screen w-full min-w-0 flex-col transition-[padding] duration-150", collapsed ? "lg:pl-[60px]" : "lg:pl-[232px]")}>
        <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center gap-2 border-b bg-background/90 px-3 backdrop-blur sm:px-5">
          <Button variant="ghost" size="icon-sm" className="lg:hidden" onClick={() => setMobileOpen(true)}>
            <Menu className="h-4 w-4" />
            <span className="sr-only">Open navigation</span>
          </Button>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" className="max-w-[220px] gap-2 px-2 font-medium">
                <span className="flex h-5 w-5 items-center justify-center rounded bg-muted">
                  <Building2 className="h-3 w-3" />
                </span>
                <span className="truncate">{workspace.name}</span>
                <ChevronDown className="h-3 w-3 shrink-0 text-muted-foreground" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-64">
              <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
              {workspaces.map((item) => (
                <DropdownMenuItem key={item.id} onClick={() => switchWorkspace(item.id)} className="gap-2">
                  <span className="flex h-5 w-5 items-center justify-center rounded bg-muted text-[10px] font-semibold uppercase">
                    {item.name.slice(0, 1)}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{item.name}</span>
                  {item.id === workspace.id && <Check className="h-3.5 w-3.5 text-muted-foreground" />}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => setCreateOpen(true)} className="gap-2">
                <Plus className="h-4 w-4" /> Create workspace
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          <div className="ml-auto flex items-center gap-0.5">
            <button
              onClick={() => setSearchOpen(true)}
              className="mr-1 hidden h-8 items-center gap-2 rounded-md border bg-muted/30 px-2.5 text-xs text-muted-foreground transition-colors hover:bg-muted sm:flex"
            >
              <Search className="h-3.5 w-3.5" />
              <span>Search</span>
              <kbd className="rounded border bg-background px-1 font-mono text-[10px] text-muted-foreground">⌘K</kbd>
            </button>
            <Button variant="ghost" size="icon-sm" className="sm:hidden" onClick={() => setSearchOpen(true)}>
              <Search className="h-4 w-4" />
            </Button>
            <ThemeToggle />
            <NotificationBell />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button className="ml-1 flex items-center gap-2 rounded-md p-1 transition-colors hover:bg-accent" aria-label="Account menu">
                  <Avatar className="h-7 w-7">
                    <AvatarFallback>{initials(user.name || user.email)}</AvatarFallback>
                  </Avatar>
                  <ChevronDown className="hidden h-3 w-3 text-muted-foreground sm:block" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-60">
                <div className="px-2 py-2">
                  <p className="truncate text-sm font-medium">{user.name}</p>
                  <p className="truncate text-xs text-muted-foreground">{user.email}</p>
                  <Badge variant="muted" className="mt-2 capitalize">
                    {role}
                  </Badge>
                </div>
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild>
                  <Link href="/settings" className="gap-2">
                    <UserRound className="h-4 w-4" /> Profile & preferences
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link href="/settings?tab=workspace" className="gap-2">
                    <Settings className="h-4 w-4" /> Workspace settings
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => window.open("/api/docs", "_blank")} className="gap-2">
                  <CircleHelp className="h-4 w-4" /> API documentation
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => signOut({ callbackUrl: "/login" })} className="gap-2 text-red-600 dark:text-red-400">
                  <LogOut className="h-4 w-4" /> Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>

        <main className="min-w-0 flex-1">{children}</main>
      </div>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <form onSubmit={createWorkspace}>
            <DialogHeader>
              <DialogTitle>Create workspace</DialogTitle>
              <DialogDescription>Workspaces keep monitors, incidents and members isolated.</DialogDescription>
            </DialogHeader>
            <div className="mt-4 space-y-1.5">
              <Label htmlFor="workspace-name">Workspace name</Label>
              <Input
                id="workspace-name"
                value={newWorkspace}
                onChange={(e) => setNewWorkspace(e.target.value)}
                placeholder="Acme Operations"
                autoFocus
                required
              />
            </div>
            <DialogFooter className="mt-5">
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={creating || !newWorkspace.trim()}>
                {creating ? "Creating…" : "Create workspace"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <SearchDialog open={searchOpen} onOpenChange={setSearchOpen} />
    </div>
  );
}

function NotificationBell() {
  const router = useRouter();
  const { data, mutate } = useApi<NotificationsResponse>("/api/notifications/inapp", {
    refreshInterval: 30_000,
  });
  const unread = data?.unreadCount ?? 0;

  async function markAll() {
    await fetch("/api/notifications/inapp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ all: true }),
    });
    mutate();
  }

  async function open(item: InAppNotification) {
    if (!item.readAt) {
      await fetch("/api/notifications/inapp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: item.id }),
      });
    }
    mutate();
    if (item.incidentId) router.push(`/incidents/${item.incidentId}`);
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" className="relative" aria-label="Notifications">
          <Bell className="h-4 w-4" />
          {unread > 0 && (
            <span className="absolute right-1 top-1 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-red-500 px-0.5 text-[9px] font-semibold text-white">
              {unread > 9 ? "9+" : unread}
            </span>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[340px] p-0">
        <div className="flex items-center justify-between border-b px-3 py-2.5">
          <p className="text-sm font-medium">Notifications</p>
          {unread > 0 && (
            <button onClick={markAll} className="text-[11px] text-muted-foreground hover:text-foreground">
              Mark all read
            </button>
          )}
        </div>
        <div className="max-h-[360px] overflow-y-auto">
          {(data?.notifications.length ?? 0) === 0 && (
            <p className="px-3 py-8 text-center text-sm text-muted-foreground">You’re all caught up.</p>
          )}
          {data?.notifications.map((item) => (
            <button
              key={item.id}
              onClick={() => open(item)}
              className={cn(
                "block w-full border-b px-3 py-3 text-left transition-colors last:border-0 hover:bg-accent",
                !item.readAt && "bg-primary/[0.03]",
              )}
            >
              <div className="flex items-start gap-2">
                <span
                  className={cn(
                    "mt-1 h-1.5 w-1.5 shrink-0 rounded-full",
                    item.level === "success" ? "bg-emerald-500" : item.level === "error" ? "bg-red-500" : "bg-blue-500",
                  )}
                />
                <div className="min-w-0">
                  <p className="truncate text-xs font-medium">{item.title}</p>
                  <p className="mt-0.5 line-clamp-2 text-[11px] leading-4 text-muted-foreground">{item.body}</p>
                  <p className="mt-1 text-[10px] text-muted-foreground">{formatRelative(item.createdAt)}</p>
                </div>
              </div>
            </button>
          ))}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function SearchDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const { data, isLoading } = useApi<{ monitors: MonitorSearchItem[] }>(open ? "/api/monitors" : null);
  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const monitors = (data?.monitors ?? []).filter(
      (monitor) => !q || monitor.name.toLowerCase().includes(q) || monitor.target.toLowerCase().includes(q),
    );
    const pages = PAGES.filter((page) => !q || page.label.toLowerCase().includes(q));
    return { monitors: monitors.slice(0, 8), pages: pages.slice(0, 5) };
  }, [data, query]);

  function go(href: string) {
    onOpenChange(false);
    setQuery("");
    router.push(href);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="top-[20%] max-w-lg translate-y-0 gap-0 p-0">
        <DialogTitle className="sr-only">Search</DialogTitle>
        <div className="flex items-center gap-2 border-b px-3">
          <Search className="h-4 w-4 text-muted-foreground" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search monitors, pages…"
            className="h-11 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
            autoFocus
          />
          <kbd className="rounded border px-1 text-[10px] text-muted-foreground">esc</kbd>
        </div>
        <div className="max-h-[380px] overflow-y-auto p-2">
          {results.monitors.length > 0 && (
            <div className="mb-1">
              <p className="px-2 py-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Monitors</p>
              {results.monitors.map((monitor) => (
                <button
                  key={monitor.id}
                  onClick={() => go(`/monitors/${monitor.id}`)}
                  className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-2 text-left hover:bg-accent"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm">{monitor.name}</span>
                    <span className="block truncate text-[11px] text-muted-foreground">{monitor.target}</span>
                  </span>
                  <span className="shrink-0 text-[10px] capitalize text-muted-foreground">{monitor.currentStatus}</span>
                </button>
              ))}
            </div>
          )}
          {results.pages.length > 0 && (
            <div>
              <p className="px-2 py-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Pages</p>
              {results.pages.map((page) => (
                <button
                  key={page.href}
                  onClick={() => go(page.href)}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-sm hover:bg-accent"
                >
                  {page.label}
                </button>
              ))}
            </div>
          )}
          {isLoading && <p className="px-2 py-6 text-center text-sm text-muted-foreground">Searching…</p>}
          {!isLoading && results.monitors.length === 0 && results.pages.length === 0 && (
            <p className="px-2 py-6 text-center text-sm text-muted-foreground">No results.</p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
