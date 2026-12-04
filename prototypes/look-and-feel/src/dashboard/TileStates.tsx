import { CircleAlert, RotateCw, SearchX } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button, Skeleton } from "@/ui/primitives";

/** Each tile loads, fails, and empties on its own, in its final shape. */
export function TileError({ compact }: { compact?: boolean }) {
  return (
    <div className={cn("flex flex-1 flex-col items-start justify-center gap-2", !compact && "items-center text-center")}>
      <p className="flex items-center gap-1.5 text-[13px] font-medium text-fg">
        <CircleAlert className="size-4 text-warning" />
        Couldn't load this tile.
      </p>
      {!compact && <p className="text-[12.5px] text-fg-3">The query timed out after 30 seconds.</p>}
      <Button size="sm">
        <RotateCw /> Retry
      </Button>
    </div>
  );
}

export function TileEmpty({ compact }: { compact?: boolean }) {
  return (
    <div className={cn("flex flex-1 flex-col justify-center gap-1", !compact && "items-center text-center")}>
      {!compact && <SearchX className="mb-1 size-6 text-fg-3" />}
      <p className="text-[13px] font-medium text-fg-2">No data matches these filters.</p>
      {!compact && <p className="text-[12.5px] text-fg-3">Try a longer date range or clear the channel filter.</p>}
    </div>
  );
}

/** Chart skeleton: axis stubs and bars in the chart's final size. */
export function ChartSkeleton({ height = 260 }: { height?: number }) {
  const bars = [0.55, 0.62, 0.6, 0.7, 0.74, 0.86, 0.6, 0.68];
  return (
    <div className="flex items-end gap-3 pl-12" style={{ height }}>
      {bars.map((h, i) => (
        <Skeleton key={i} className="flex-1 rounded-t-md rounded-b-none" style={{ height: `${h * 100}%` }} />
      ))}
    </div>
  );
}
