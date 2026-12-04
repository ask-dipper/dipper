import { Sparkline } from "@/charts/charts";
import type { Kpi } from "@/data/sample";
import { change, formatValue } from "@/lib/format";
import { Card, Skeleton } from "@/ui/primitives";
import { ChangeBadge } from "./ChangeBadge";
import { TileEmpty, TileError } from "./TileStates";

export type TileState = "ready" | "loading" | "error" | "empty";

export function KpiTile({
  kpi,
  comparison = "previous period",
  previousRange,
  sparkline,
  state = "ready",
  badgeOpen,
}: {
  kpi: Kpi;
  /** Words after "vs", from the viewer's comparison choice. */
  comparison?: string | null;
  previousRange: string;
  sparkline?: boolean;
  state?: TileState;
  badgeOpen?: boolean;
}) {
  const { metric } = kpi;
  const delta = comparison ? change(metric, kpi.value, kpi.previous) : null;
  const trend = kpi.trend.map((v, i) => ({ date: new Date(2026, 8, 7 + i * 7), v, p: kpi.previousTrend[i] }));

  return (
    <Card className="flex min-h-[132px] flex-col gap-2 p-5" aria-busy={state === "loading"}>
      <h3 className="text-[13.5px] font-medium text-fg-2">{metric.label}</h3>
      {state === "loading" && <KpiSkeleton />}
      {state === "error" && <TileError compact />}
      {state === "empty" && <TileEmpty compact />}
      {state === "ready" && (
        <>
          <div className="flex items-center justify-between gap-3">
            <span className="text-[28px] leading-none font-bold tracking-tight text-fg tabular-nums">
              {formatValue(kpi.value, metric.format)}
            </span>
            {delta && (
              <ChangeBadge
                change={delta}
                open={badgeOpen}
                previousText={`${capitalize(comparison ?? "")}: ${formatValue(kpi.previous, metric.format)} · ${previousRange}`}
              />
            )}
          </div>
          <p className="text-[12.5px] text-fg-3">{comparison ? `vs ${comparison}` : "No comparison"}</p>
          {sparkline && (
            <div className="mt-auto pt-1">
              <Sparkline data={trend} valueKey="v" previousKey={comparison ? "p" : undefined} />
            </div>
          )}
        </>
      )}
    </Card>
  );
}

function KpiSkeleton() {
  return (
    <>
      <div className="flex items-center justify-between">
        <Skeleton className="h-7 w-32" />
        <Skeleton className="h-6 w-14 rounded-full" />
      </div>
      <Skeleton className="h-3.5 w-24" />
    </>
  );
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
