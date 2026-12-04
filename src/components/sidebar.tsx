"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Activity, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { cn } from "@/lib/utils";
import { can } from "@/lib/permissions";
import { NAV_SECTIONS, SETTINGS_ITEM, type NavItem } from "@/components/nav-items";
import { useWorkspace } from "@/components/workspace-provider";
import { Button } from "@/components/ui/button";

function isActive(pathname: string, href: string): boolean {
  if (href === "/dashboard") return pathname === "/dashboard";
  return pathname === href || pathname.startsWith(`${href}/`);
}

function NavLink({
  item,
  collapsed,
  onNavigate,
  openIncidents,
}: {
  item: NavItem;
  collapsed: boolean;
  onNavigate?: () => void;
  openIncidents: number;
}) {
  const pathname = usePathname();
  const active = isActive(pathname, item.href);
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      title={collapsed ? item.label : undefined}
      className={cn(
        "group flex h-8 items-center gap-2.5 rounded-md px-2.5 text-[13px] font-medium transition-colors",
        active
          ? "bg-sidebar-accent text-foreground"
          : "text-muted-foreground hover:bg-sidebar-accent/70 hover:text-foreground",
        collapsed && "justify-center px-0",
      )}
    >
      <Icon className={cn("h-4 w-4 shrink-0", active ? "text-foreground" : "text-muted-foreground")} />
      {!collapsed && <span className="truncate">{item.label}</span>}
      {!collapsed && item.badge === "incidents" && openIncidents > 0 && (
        <span className="ml-auto rounded-full bg-red-500/10 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-red-600 dark:text-red-400">
          {openIncidents > 99 ? "99+" : openIncidents}
        </span>
      )}
    </Link>
  );
}

export function SidebarContent({
  collapsed = false,
  onNavigate,
  onToggle,
  openIncidents,
}: {
  collapsed?: boolean;
  onNavigate?: () => void;
  onToggle?: () => void;
  openIncidents: number;
}) {
  const { role } = useWorkspace();
  return (
    <div className="flex h-full flex-col">
      <div className={cn("flex h-14 items-center border-b px-4", collapsed && "justify-center px-0")}>
        <Link href="/dashboard" className="flex items-center gap-2.5" onClick={onNavigate}>
          <span className="flex h-7 w-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <Activity className="h-4 w-4" />
          </span>
          {!collapsed && <span className="text-sm font-semibold tracking-tight">PulseWatch</span>}
        </Link>
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto px-2 py-4">
        {NAV_SECTIONS.map((section) => {
          const items = section.items.filter((item) => can(role, item.permission));
          if (items.length === 0) return null;
          return (
            <div key={section.label}>
              {!collapsed && (
                <p className="mb-1 px-2.5 text-[10px] font-medium uppercase tracking-[0.08em] text-muted-foreground/70">
                  {section.label}
                </p>
              )}
              <div className="space-y-0.5">
                {items.map((item) => (
                  <NavLink
                    key={item.href}
                    item={item}
                    collapsed={collapsed}
                    onNavigate={onNavigate}
                    openIncidents={openIncidents}
                  />
                ))}
              </div>
            </div>
          );
        })}
      </div>

      <div className="border-t p-2">
        {can(role, SETTINGS_ITEM.permission) && (
          <NavLink item={SETTINGS_ITEM} collapsed={collapsed} onNavigate={onNavigate} openIncidents={openIncidents} />
        )}
        {onToggle && (
          <Button
            variant="ghost"
            size="sm"
            onClick={onToggle}
            className={cn("mt-0.5 h-8 w-full justify-start gap-2.5 px-2.5 text-muted-foreground", collapsed && "justify-center px-0")}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
            {!collapsed && <span className="text-[13px] font-medium">Collapse</span>}
          </Button>
        )}
      </div>
    </div>
  );
}
