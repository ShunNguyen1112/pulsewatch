import {
  BellRing,
  CalendarClock,
  FileBarChart,
  Globe2,
  LayoutDashboard,
  Radar,
  ScrollText,
  Settings,
  Siren,
  type LucideIcon,
} from "lucide-react";
import type { Permission } from "@/lib/permissions";

export type NavItem = {
  label: string;
  href: string;
  icon: LucideIcon;
  permission: Permission;
  badge?: "incidents";
};

export const NAV_SECTIONS: Array<{ label: string; items: NavItem[] }> = [
  {
    label: "Monitoring",
    items: [
      { label: "Overview", href: "/dashboard", icon: LayoutDashboard, permission: "workspace:read" },
      { label: "Monitors", href: "/monitors", icon: Radar, permission: "monitors:read" },
      { label: "Incidents", href: "/incidents", icon: Siren, permission: "incidents:read", badge: "incidents" },
    ],
  },
  {
    label: "Communicate",
    items: [
      { label: "Status Pages", href: "/status-pages", icon: Globe2, permission: "status_pages:read" },
      { label: "Maintenance Windows", href: "/maintenance", icon: CalendarClock, permission: "maintenance:read" },
      { label: "Alert Channels", href: "/alerts", icon: BellRing, permission: "channels:read" },
    ],
  },
  {
    label: "Analyze",
    items: [
      { label: "Reports", href: "/reports", icon: FileBarChart, permission: "reports:read" },
      { label: "Activity Logs", href: "/activity", icon: ScrollText, permission: "audit:read" },
    ],
  },
];

export const SETTINGS_ITEM: NavItem = {
  label: "Settings",
  href: "/settings",
  icon: Settings,
  permission: "settings:read",
};
