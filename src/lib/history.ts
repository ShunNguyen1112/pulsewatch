export type DailyBarStatus = "up" | "down" | "degraded" | "maintenance" | "unknown";

export type DailyBar = {
  date: string;
  status: DailyBarStatus;
  uptimePercent: number | null;
  downtimeSeconds: number;
  maintenanceSeconds: number;
  totalChecks: number;
};

const TO_CHAR: Record<DailyBarStatus, string> = {
  up: "U",
  down: "D",
  degraded: "G",
  maintenance: "M",
  unknown: "?",
};

const FROM_CHAR: Record<string, DailyBarStatus> = {
  U: "up",
  D: "down",
  G: "degraded",
  M: "maintenance",
  "?": "unknown",
};

/** Compact 90-day status history for list endpoints (1 character per day). */
export function encodeHistory(bars: DailyBar[]): string {
  return bars.map((bar) => TO_CHAR[bar.status] ?? "?").join("");
}

export function decodeHistory(history: string, days = 90, end = new Date()): DailyBar[] {
  const normalized = (history ?? "").slice(-days).padEnd(days, "?");
  const endDay = Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate());
  const start = endDay - (days - 1) * 86_400_000;
  return Array.from({ length: days }, (_, index) => {
    const date = new Date(start + index * 86_400_000);
    return {
      date: date.toISOString().slice(0, 10),
      status: FROM_CHAR[normalized[index] ?? "?"] ?? "unknown",
      uptimePercent: null,
      downtimeSeconds: 0,
      maintenanceSeconds: 0,
      totalChecks: 0,
    };
  });
}
