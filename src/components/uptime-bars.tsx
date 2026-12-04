import { cn } from "@/lib/utils";
import { STATUS_META } from "@/lib/constants";
import { decodeHistory, type DailyBar } from "@/lib/history";

const BAR_COLORS: Record<DailyBar["status"], string> = {
  up: "bg-emerald-500/80 hover:bg-emerald-500",
  down: "bg-red-500/85 hover:bg-red-500",
  degraded: "bg-orange-500/85 hover:bg-orange-500",
  maintenance: "bg-blue-500/80 hover:bg-blue-500",
  unknown: "bg-muted-foreground/20 hover:bg-muted-foreground/35",
};

export function UptimeBars({
  bars,
  history,
  days = 90,
  className,
  showLegend = false,
}: {
  bars?: DailyBar[];
  history?: string;
  days?: number;
  className?: string;
  showLegend?: boolean;
}) {
  const data = bars ?? decodeHistory(history ?? "", days);
  const padded = Array.from({ length: days }, (_, index) => {
    const bar = data[data.length - days + index];
    return bar ?? { date: "", status: "unknown" as const, uptimePercent: null, downtimeSeconds: 0, maintenanceSeconds: 0, totalChecks: 0 };
  });
  return (
    <div className={cn("space-y-2", className)}>
      <div className="flex h-6 w-full items-stretch gap-[2px] overflow-hidden rounded-[3px]">
        {padded.map((bar, index) => {
          const label = bar.date
            ? `${bar.date} · ${STATUS_META[bar.status].label}`
            : "No data";
          return (
            <div
              key={`${bar.date}-${index}`}
              title={label}
              className={cn("min-w-[2px] flex-1 rounded-[1px] transition-colors", BAR_COLORS[bar.status])}
            />
          );
        })}
      </div>
      {showLegend && (
        <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
          {(["up", "degraded", "down", "maintenance", "unknown"] as const).map((status) => (
            <span key={status} className="inline-flex items-center gap-1.5">
              <span className={cn("h-2 w-2 rounded-[2px]", BAR_COLORS[status])} />
              {STATUS_META[status].label}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
