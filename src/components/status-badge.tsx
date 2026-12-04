import { cn } from "@/lib/utils";
import { STATUS_META } from "@/lib/constants";
import type { MonitorStatus } from "@/db/schema";

export function StatusBadge({
  status,
  className,
  showLabel = true,
}: {
  status: MonitorStatus | string;
  className?: string;
  showLabel?: boolean;
}) {
  const meta = STATUS_META[status as MonitorStatus] ?? STATUS_META.unknown;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium capitalize",
        meta.className,
        className,
      )}
    >
      <span className={cn("h-1.5 w-1.5 rounded-full", meta.dot)} />
      {showLabel ? meta.label : null}
    </span>
  );
}
