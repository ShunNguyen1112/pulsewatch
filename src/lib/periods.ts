export type PeriodKey =
  | "24h"
  | "7d"
  | "30d"
  | "90d"
  | "day"
  | "week"
  | "month"
  | "prev_month"
  | "quarter"
  | "year"
  | "custom";

export type ResolvedPeriod = {
  key: PeriodKey;
  from: Date;
  to: Date;
  label: string;
  granularity: "hour" | "day";
};

function startOfUtcDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

export function resolvePeriod(
  key: PeriodKey,
  options: { from?: string; to?: string; now?: Date } = {},
): ResolvedPeriod {
  const now = options.now ?? new Date();
  let from: Date;
  let to: Date = now;

  switch (key) {
    case "24h":
      from = new Date(now.getTime() - 24 * 3600_000);
      return { key, from, to, label: "Last 24 hours", granularity: "hour" };
    case "7d":
      from = new Date(now.getTime() - 7 * 86_400_000);
      return { key, from, to, label: "Last 7 days", granularity: "hour" };
    case "30d":
      from = new Date(now.getTime() - 30 * 86_400_000);
      return { key, from, to, label: "Last 30 days", granularity: "day" };
    case "90d":
      from = new Date(now.getTime() - 90 * 86_400_000);
      return { key, from, to, label: "Last 90 days", granularity: "day" };
    case "day":
      from = startOfUtcDay(now);
      return { key, from, to, label: now.toISOString().slice(0, 10), granularity: "hour" };
    case "week": {
      const day = now.getUTCDay();
      const mondayOffset = (day + 6) % 7;
      from = new Date(startOfUtcDay(now).getTime() - mondayOffset * 86_400_000);
      return { key, from, to, label: "This week", granularity: "day" };
    }
    case "quarter": {
      const quarter = Math.floor(now.getUTCMonth() / 3);
      from = new Date(Date.UTC(now.getUTCFullYear(), quarter * 3, 1));
      return { key, from, to, label: `Q${quarter + 1} ${now.getUTCFullYear()}`, granularity: "day" };
    }
    case "year":
      from = new Date(Date.UTC(now.getUTCFullYear(), 0, 1));
      return { key, from, to, label: String(now.getUTCFullYear()), granularity: "day" };
    case "month":
      from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
      return { key, from, to, label: now.toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }), granularity: "day" };
    case "prev_month":
      from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
      to = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1) - 1);
      return {
        key,
        from,
        to,
        label: from.toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }),
        granularity: "day",
      };
    case "custom":
    default: {
      from = options.from ? new Date(options.from) : new Date(now.getTime() - 30 * 86_400_000);
      to = options.to ? new Date(options.to) : now;
      if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to <= from) {
        throw new Error("Invalid custom date range");
      }
      return {
        key: "custom",
        from,
        to,
        label: `${from.toISOString().slice(0, 10)} – ${to.toISOString().slice(0, 10)}`,
        granularity: to.getTime() - from.getTime() <= 2 * 86_400_000 ? "hour" : "day",
      };
    }
  }
}

export function slaPeriodRange(period: "monthly" | "quarterly" | "yearly" | "rolling_30d", now = new Date()) {
  if (period === "rolling_30d") {
    return { from: new Date(now.getTime() - 30 * 86_400_000), to: now, label: "Rolling 30 days" };
  }
  if (period === "monthly") {
    return {
      from: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)),
      to: now,
      label: now.toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }),
    };
  }
  if (period === "quarterly") {
    const quarter = Math.floor(now.getUTCMonth() / 3);
    return {
      from: new Date(Date.UTC(now.getUTCFullYear(), quarter * 3, 1)),
      to: now,
      label: `Q${quarter + 1} ${now.getUTCFullYear()}`,
    };
  }
  return {
    from: new Date(Date.UTC(now.getUTCFullYear(), 0, 1)),
    to: now,
    label: String(now.getUTCFullYear()),
  };
}

export function dailyBuckets(from: Date, to: Date): Date[] {
  const buckets: Date[] = [];
  let cursor = startOfUtcDay(from);
  while (cursor < to) {
    buckets.push(new Date(cursor));
    cursor = new Date(cursor.getTime() + 86_400_000);
  }
  return buckets;
}
