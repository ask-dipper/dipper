// What a tile shows while its dataset loads: gray blocks in the shape of what will replace them
// (concept/interface.md#shared-states), each filling with water from the bottom and clearing again
// (DESIGN.md, "Bird and water"). The blocks hold still and dry for someone who asked for less
// motion.
import type { CSSProperties, ReactNode } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";

/** A gray block that water rises through while it waits. Every loading block wears it. */
export const LOADING_BLOCK =
  "relative overflow-hidden bg-hover after:absolute after:inset-0 after:origin-bottom after:animate-water-rise after:bg-water/15 motion-reduce:after:hidden";

/** One gray block. */
export function Block({
  className,
  style,
}: {
  className?: string;
  style?: CSSProperties;
}): ReactNode {
  return (
    <div aria-hidden="true" className={cn(LOADING_BLOCK, "rounded-md", className)} style={style} />
  );
}

/** Says "Loading" to a screen reader, once for the whole shape. */
export function Shape({
  className,
  children,
}: {
  className: string;
  children: ReactNode;
}): ReactNode {
  return (
    <div role="status" aria-label="Loading" className={className}>
      {children}
    </div>
  );
}

/** A KPI's number, its change, and its dates. */
export function KpiSkeleton(): ReactNode {
  return (
    <Shape className="flex h-full flex-col justify-end gap-2">
      <div className="flex flex-col items-start gap-1.5">
        <Block className="h-7 w-32" />
        <Block className="h-6 w-14 rounded-full" />
      </div>
      <Block className="h-3.5 w-24" />
    </Shape>
  );
}

/** The heights of a bar chart's stand-in bars, as shares of the plot. */
const BARS = [0.55, 0.62, 0.6, 0.7, 0.74, 0.86, 0.6, 0.68];

/** A line chart's stand-in line, on a 100 by 40 grid stretched over the plot. */
const LINE = "0,30 12,26 24,28 36,19 48,22 60,13 72,16 84,8 100,11";

/** A bar chart's stand-in bars, as in the prototype. */
export function BarsPlot(): ReactNode {
  return (
    <div className="flex min-w-0 flex-1 items-end gap-3">
      {BARS.map((share, index) => (
        <Block
          key={index}
          className="flex-1 rounded-b-none"
          style={{ height: `${String(share * 100)}%` }}
        />
      ))}
    </div>
  );
}

/** A line chart's stand-in line. */
export function LinePlot(): ReactNode {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 100 40"
      preserveAspectRatio="none"
      className="min-w-0 flex-1 text-line-strong"
    >
      <polyline
        points={LINE}
        fill="none"
        stroke="currentColor"
        strokeWidth={3}
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

/** Where a scatter plot's stand-in points sit, as shares of the plot from its left and bottom. */
const DOTS = [
  [0.06, 0.2],
  [0.16, 0.34],
  [0.24, 0.22],
  [0.34, 0.5],
  [0.45, 0.4],
  [0.52, 0.64],
  [0.64, 0.55],
  [0.72, 0.8],
  [0.84, 0.68],
  [0.94, 0.9],
] as const;

/** A scatter plot's stand-in points. */
export function DotsPlot(): ReactNode {
  return (
    <div className="relative min-w-0 flex-1">
      {DOTS.map(([left, bottom]) => (
        <Block
          key={left}
          className="absolute size-2.5 rounded-full"
          style={{ left: `${String(left * 100)}%`, bottom: `${String(bottom * 100)}%` }}
        />
      ))}
    </div>
  );
}

/** A chart's axis stubs, around the stand-in for its plot, which each way to draw a chart gives. */
export function ChartSkeleton({ plot }: { plot: ReactNode }): ReactNode {
  return (
    <Shape className="flex h-full flex-col gap-3 pb-1">
      <div className="flex min-h-0 flex-1 gap-3">
        <div className="flex w-9 flex-col items-end justify-between py-1">
          <Block className="h-2.5 w-8" />
          <Block className="h-2.5 w-6" />
          <Block className="h-2.5 w-8" />
          <Block className="h-2.5 w-5" />
        </div>
        {plot}
      </div>
      <div className="flex justify-between pl-12">
        <Block className="h-2.5 w-10" />
        <Block className="h-2.5 w-10" />
        <Block className="h-2.5 w-10" />
        <Block className="h-2.5 w-10" />
      </div>
    </Shape>
  );
}

const TABLE_ROWS = [0, 1, 2, 3, 4, 5];
const TABLE_WIDTHS = ["w-24", "w-16", "w-20", "w-14"];

/** A table's header and first rows. Rows that don't fit the tile are cut off. */
export function TableSkeleton(): ReactNode {
  return (
    <Shape className="flex h-full flex-col overflow-hidden">
      <div className="flex h-10 shrink-0 items-center gap-6 border-b px-2">
        {TABLE_WIDTHS.map((width) => (
          <Block key={width} className={cn("h-3", width)} />
        ))}
      </div>
      {TABLE_ROWS.map((row) => (
        <div key={row} className="flex h-[37px] shrink-0 items-center gap-6 border-b px-2">
          {TABLE_WIDTHS.map((width) => (
            <Block key={width} className={cn("h-3.5", width)} />
          ))}
        </div>
      ))}
    </Shape>
  );
}

/** One quiet line, for a whole page that has no shape yet. */
export function LoadingLine(): ReactNode {
  return (
    <div role="status" className="flex h-full animate-late items-center p-6 text-sm text-fg-3">
      Loading…
    </div>
  );
}
