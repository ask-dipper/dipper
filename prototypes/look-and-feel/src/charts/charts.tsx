import { curveMonotoneX } from "@visx/curve";
import type { ReactNode } from "react";
import { Bar } from "@/vendor/bklit/charts/bar";
import { BarChart } from "@/vendor/bklit/charts/bar-chart";
import { BarXAxis } from "@/vendor/bklit/charts/bar-x-axis";
import { useChart } from "@/vendor/bklit/charts/chart-context";
import { FixedDomains } from "@/vendor/bklit/charts/fixed-domains";
import { Grid } from "@/vendor/bklit/charts/grid";
import { Line } from "@/vendor/bklit/charts/line";
import { LineChart } from "@/vendor/bklit/charts/line-chart";
import { ChartTooltip } from "@/vendor/bklit/charts/tooltip/chart-tooltip";
import { XAxis } from "@/vendor/bklit/charts/x-axis";
import { YAxis } from "@/vendor/bklit/charts/y-axis";

export type Row = Record<string, unknown>;

/** Palette slot to CSS variable. Slots, not hex codes, so colors follow a retheme. */
export const slotColor = (slot: number | "other") =>
  slot === "other" ? "var(--series-other)" : `var(--series-${slot})`;

const margin = { top: 12, right: 16, bottom: 40, left: 52 };

export function TrendLine({
  data,
  current,
  previous,
  formatAxis,
  formatValue,
  height = 260,
}: {
  data: Row[];
  current: { key: string; label: string };
  previous?: { key: string; label: string };
  formatAxis: (v: number) => string;
  formatValue: (v: number) => string;
  height?: number;
}) {
  return (
    <LineChart data={data} xDataKey="date" aspectRatio="" margin={margin} style={{ height }}>
      <Grid horizontal />
      {previous && (
        <Line dataKey={previous.key} stroke="var(--series-prior)" strokeWidth={2} dashFromIndex={0} fadeEdges={false} curve={curveMonotoneX} />
      )}
      <Line dataKey={current.key} stroke="var(--series-1)" strokeWidth={2.5} fadeEdges={false} curve={curveMonotoneX} />
      <XAxis numTicks={8} />
      <YAxis formatValue={formatAxis} uniqueLabels />
      <ChartTooltip
        rows={(p) => [
          { color: "var(--series-1)", label: current.label, value: formatValue(Number(p[current.key])) },
          ...(previous
            ? [{ color: "var(--series-prior)", label: previous.label, value: formatValue(Number(p[previous.key])) }]
            : []),
        ]}
      />
    </LineChart>
  );
}

/** Value labels above each bar. Bklit has none, so this reads the chart's scales. */
// Not `dataKey`: Bklit treats any child with a dataKey prop as a series and splits the band.
function BarValueLabels({ valueKey, format }: { valueKey: string; format: (v: number) => string }) {
  const { data, barScale, bandWidth, barXAccessor, yScale } = useChart();
  if (!(barScale && bandWidth && barXAccessor)) return null;
  return (
    <g>
      {data.map((d) => {
        const value = Number(d[valueKey]);
        const x = (barScale(barXAccessor(d)) ?? 0) + bandWidth / 2;
        return (
          <text
            key={barXAccessor(d)}
            x={x}
            y={yScale(value) - 8}
            textAnchor="middle"
            className="fill-fg text-[12px] font-semibold"
          >
            {format(value)}
          </text>
        );
      })}
    </g>
  );
}

export function CategoryBars({
  data,
  xKey,
  valueKey,
  label,
  slotKey,
  formatAxis,
  formatValue,
  height = 260,
  labels = true,
  everyName = true,
}: {
  data: Row[];
  xKey: string;
  valueKey: string;
  label: string;
  slotKey: string;
  formatAxis: (v: number) => string;
  formatValue: (v: number) => string;
  height?: number;
  /** Value above each bar. Off in narrow places like chat, where labels collide. */
  labels?: boolean;
  /** Name every bar, shortened if needed. On for categories; off for dates, which can skip labels. */
  everyName?: boolean;
}) {
  const fillFor = (d: Row) => slotColor(d[slotKey] === "other" ? "other" : Number(d[slotKey]));
  return (
    <div style={{ height }}>
    <BarChart data={data} xDataKey={xKey} aspectRatio="" margin={{ ...margin, top: labels ? 28 : 12 }} className="h-full" barGap={0.28}>
      <Grid horizontal />
      <Bar dataKey={valueKey} getFill={fillFor} lineCap={6} />
      {labels && <BarValueLabels valueKey={valueKey} format={formatAxis} />}
      <BarXAxis maxLabels={12} showAllLabels={everyName} />
      <YAxis formatValue={formatAxis} uniqueLabels />
      <ChartTooltip
        rows={(p) => [{ color: fillFor(p), label, value: formatValue(Number(p[valueKey])) }]}
      />
    </BarChart>
    </div>
  );
}

/** Small trend line. Its range fits the data, not zero, so a 4% change still shows. */
export function Sparkline({ data, valueKey, previousKey }: { data: Row[]; valueKey: string; previousKey?: string }) {
  const values = data.flatMap((d) => [d[valueKey], previousKey ? d[previousKey] : undefined]).filter((v) => typeof v === "number");
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const pad = (hi - lo) * 0.12 || 1;
  return (
    <FixedDomains.Provider value={{ left: [lo - pad, hi + pad] }}>
    <LineChart
      data={data}
      xDataKey="date"
      aspectRatio=""
      margin={{ top: 3, right: 3, bottom: 3, left: 3 }}
      style={{ width: "100%", height: 40, pointerEvents: "none" }}
      animationDuration={0}
      yDomainTween={false}
    >
      {previousKey && (
        <Line dataKey={previousKey} stroke="var(--series-prior)" strokeWidth={1.5} dashFromIndex={0} animate={false} showHighlight={false} fadeEdges={false} />
      )}
      <Line dataKey={valueKey} stroke="var(--series-1)" strokeWidth={2} animate={false} showHighlight={false} fadeEdges={false} curve={curveMonotoneX} />
    </LineChart>
    </FixedDomains.Provider>
  );
}

export function Legend({ items }: { items: { label: string; color: string; dashed?: boolean }[] }) {
  return (
    <ul className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[12.5px] text-fg-2">
      {items.map((it) => (
        <li key={it.label} className="flex items-center gap-2">
          <svg width="18" height="6" aria-hidden>
            <line
              x1="1"
              x2="17"
              y1="3"
              y2="3"
              stroke={it.color}
              strokeWidth={2.5}
              strokeLinecap="round"
              strokeDasharray={it.dashed ? "4 3" : undefined}
            />
          </svg>
          {it.label}
        </li>
      ))}
    </ul>
  );
}

export function ChartFrame({ children }: { children: ReactNode }) {
  return <div className="-mx-1 min-w-0">{children}</div>;
}
