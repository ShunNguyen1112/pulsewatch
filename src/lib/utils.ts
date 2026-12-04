import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { format, formatDistanceToNowStrict, isValid } from "date-fns";
import { formatInTimeZone } from "date-fns-tz";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function asDate(value: Date | string | number | null | undefined): Date | null {
  if (value === null || value === undefined) return null;
  const d = value instanceof Date ? value : new Date(value);
  return isValid(d) ? d : null;
}

export function formatDateTime(
  value: Date | string | null | undefined,
  timezone = "UTC",
  pattern = "MMM d, yyyy HH:mm",
): string {
  const d = asDate(value);
  if (!d) return "—";
  try {
    return formatInTimeZone(d, timezone, pattern);
  } catch {
    return format(d, pattern);
  }
}

export function formatDate(value: Date | string | null | undefined, timezone = "UTC"): string {
  return formatDateTime(value, timezone, "MMM d, yyyy");
}

export function formatTime(value: Date | string | null | undefined, timezone = "UTC"): string {
  return formatDateTime(value, timezone, "HH:mm:ss");
}

export function formatRelative(value: Date | string | null | undefined): string {
  const d = asDate(value);
  if (!d) return "—";
  return `${formatDistanceToNowStrict(d)} ago`;
}

export function formatRelativeFuture(value: Date | string | null | undefined): string {
  const d = asDate(value);
  if (!d) return "—";
  return formatDistanceToNowStrict(d);
}

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || Number.isNaN(seconds)) return "—";
  if (seconds < 1) return "<1s";
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

export function formatDurationShort(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || Number.isNaN(seconds)) return "—";
  if (seconds < 60) return `${Math.floor(seconds)}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86400) return `${(seconds / 3600).toFixed(1)}h`;
  return `${(seconds / 86400).toFixed(1)}d`;
}

export function formatPercent(value: number | null | undefined, digits = 2, suffix = "%"): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "No data";
  return `${value.toFixed(digits)}${suffix}`;
}

export function formatMs(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  if (value >= 1000) return `${(value / 1000).toFixed(2)}s`;
  return `${Math.round(value)}ms`;
}

export function formatNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return new Intl.NumberFormat("en-US").format(value);
}

export function formatDateRange(start: Date, end: Date, timezone = "UTC"): string {
  return `${formatDate(start, timezone)} – ${formatDate(end, timezone)}`;
}

export function slugify(input: string): string {
  return input
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

export function truncate(value: string, max = 80): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join("");
}

export function uptimeTone(value: number | null | undefined): string {
  if (value === null || value === undefined) return "text-muted-foreground";
  if (value >= 99.9) return "text-emerald-600 dark:text-emerald-400";
  if (value >= 99) return "text-amber-600 dark:text-amber-400";
  return "text-red-600 dark:text-red-400";
}

export function getInitialsFromEmail(email: string): string {
  return email.slice(0, 2).toUpperCase();
}

export function safeJsonParse<T>(value: string, fallback: T): T {
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

export function toCsv(rows: Array<Record<string, unknown>>, columns: string[]): string {
  const escape = (value: unknown) => {
    if (value === null || value === undefined) return "";
    const str = String(value);
    return /[",\n\r]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
  };
  return [columns.join(","), ...rows.map((row) => columns.map((c) => escape(row[c])).join(","))].join("\r\n");
}
