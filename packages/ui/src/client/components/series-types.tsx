// How each type of series chart is drawn on Bklit: the one place the types differ.
// A new type is an entry here, and the compiler asks for it once core's series kind names it.
import type { SeriesType } from "@dipper/core/browser";
import { curveMonotoneX } from "@visx/curve";
import type { ReactNode } from "react";
import type { XKind } from "../charts/x-model.ts";
import { AreaChart } from "../charts/area-chart.tsx";
import { Area } from "../charts/area.tsx";
import { BarChart } from "../charts/bar-chart.tsx";
import { HorizontalBarChart } from "../charts/horizontal-bar-axes.tsx";
import { BarXAxis } from "../charts/bar-x-axis.tsx";
import { Bar } from "../charts/bar.tsx";
import { LineChart } from "../charts/line-chart.tsx";
import { Line } from "../charts/line.tsx";
import { XAxis } from "../charts/x-axis.tsx";
import type { ChartSeries } from "../data/series.ts";
import type { LineConfig } from "../charts/chart-context.tsx";
import { BASE, STACK_HIGH, STACK_LOW, stackedRows, TOP } from "../data/stack.ts";
import { revealMotion } from "./draw-in.tsx";
import { BarsPlot, LinePlot } from "../states/skeleton.tsx";

/** What every Bklit chart takes: its rows, with a `label` for each bucket, and its margin. */
interface Plot {
  readonly data: Record<string, unknown>[];
  readonly margin: { top: number; right: number; bottom: number; left: number };
  /** How a line or area places its rows across the plot (charts/x-model.ts). Bars band them all. */
  readonly xKind: XKind;
  /** How long the chart takes to draw in, in milliseconds (draw-in.tsx). At 0 it doesn't. */
  readonly reveal: number;
  /**
   * The series the value axis is fitted to: all of the chart's, so the axis holds still when the
   * chart leaves some out.
   */
  readonly domainLines: LineConfig[];
}

/** A value the axis is fitted to. It draws nothing. */
const fitted = (dataKey: string, yAxisId?: string): LineConfig => ({
  dataKey,
  stroke: "transparent",
  strokeWidth: 0,
  yAxisId,
});

/**
 * What the drawing fits its value axis to, whichever of the series it draws: every series'
 * values, with its comparison period's unless it stacks, or the ends of the stack it draws itself.
 */
export function domainLinesOf(
  drawing: SeriesDrawing,
  series: readonly ChartSeries[],
): LineConfig[] {
  if (drawing.rows !== undefined) {
    return [fitted(STACK_LOW), fitted(STACK_HIGH)];
  }
  return series.flatMap(({ key, comparisonKey, axis }) =>
    drawing.stacks === true || comparisonKey === undefined
      ? [fitted(key, axis)]
      : [fitted(key, axis), fitted(comparisonKey, axis)],
  );
}

export interface SeriesDrawing {
  /** Bklit's chart around the marks, axes, and tooltip. */
  readonly chart: (plot: Plot, children: ReactNode[]) => ReactNode;
  /** One series' marks: its own, then its comparison period's, faded. Bars grow when `drawIn`. */
  readonly marks: (
    series: ChartSeries,
    index: number,
    all: readonly ChartSeries[],
    drawIn: boolean,
  ) => ReactNode[];
  /** Its x axis. `labelSlot` is the room its labels need when that is more than a date's. */
  readonly xAxis: (labelSlot?: number) => ReactNode;
  /** The plot's stand-in while the dataset loads. */
  readonly skeleton: ReactNode;
  /**
   * True when it stacks its series, which only sums and counts can be (data/stack.ts). The chart
   * draws other series unstacked, and a comparison period as totals in the tooltip.
   */
  readonly stacks?: true;
  /** The type it draws as when its series can't stack, when not bars side by side. */
  readonly unstacked?: SeriesType;
  /** The rows it draws, when not the chart's own: each series' place in a stack it draws itself. */
  readonly rows?: typeof stackedRows;
  /**
   * Bklit's chart with the categories down the left side and the marks running right, for a type
   * that can be drawn horizontal (series-frame.tsx). It sizes its own left margin to their names.
   */
  readonly horizontal?: (plot: Plot, children: ReactNode[]) => ReactNode;
}

/** A comparison series' color: the series' own color, faded. */
export const faded = (color: string): string => `color-mix(in oklab, ${color} 40%, transparent)`;

/** Bklit's chart, drawn in over `reveal` milliseconds (draw-in.tsx), at the height its box gives. */
const motionOf = (reveal: number, staggered = false) => ({
  aspectRatio: "",
  ...revealMotion(reveal, staggered),
});

type Marks = SeriesDrawing["marks"];

/** The most buckets an x axis labels, the same on bars and lines so their labels line up. */
const BAR_LABELS = 8;

const bars: Marks = ({ key, color, comparisonKey, fills }, _index, _all, drawIn) => {
  const current = <Bar key={key} dataKey={key} fill={color} fills={fills} animate={drawIn} />;
  return comparisonKey === undefined
    ? [current]
    : [
        current,
        <Bar key={comparisonKey} dataKey={comparisonKey} fill={faded(color)} animate={drawIn} />,
      ];
};

/** A stack's segment: square, since only a stack's outer ends could be round, with a 1px gap. */
const segments: Marks = ({ key, color }, _index, _all, drawIn) => [
  <Bar key={key} dataKey={key} fill={color} animate={drawIn} lineCap="butt" stackGap={1} />,
];

// Monotone, not Bklit's natural curve, so a line between buckets never overshoots past their
// values, such as below 0 between weeks with no sales.
const LINE = { curve: curveMonotoneX };

/**
 * The dashes of a line the chart draws dashed or dotted (concept/apps.md#series-styles). The
 * line's ends are round, so a dot is a dash of almost no length.
 */
export const DASHES = { dashed: "7 6", dotted: "0.1 6" } as const;

/** What Bklit's line takes to draw the whole of it in the series' dashes, or nothing when solid. */
const dashed = ({ stroke }: ChartSeries) =>
  stroke === undefined ? {} : { dashFromIndex: 0, dashArray: DASHES[stroke] };

/** The comparison period's line is dashed as well as faded. */
function lines(series: ChartSeries): ReactNode[] {
  const { key, color, comparisonKey, axis } = series;
  const current = (
    <Line key={key} dataKey={key} stroke={color} yAxisId={axis} {...dashed(series)} {...LINE} />
  );
  if (comparisonKey === undefined) {
    return [current];
  }
  return [
    current,
    <Line
      key={comparisonKey}
      dataKey={comparisonKey}
      stroke={faded(color)}
      strokeWidth={2}
      dashFromIndex={0}
      dashArray="4 4"
      yAxisId={axis}
      {...LINE}
    />,
  ];
}

/** An area's fill: a pale shade of its series' color, which the theme sets for light and dark. */
const shade = (color: string, percent: number): string =>
  `color-mix(in oklab, ${color} ${String(percent)}%, transparent)`;

/**
 * Areas overlap, so several are each half as strong as one alone: pale enough that the lines
 * under them show, and that their colors don't blend into one.
 */
function areas(series: ChartSeries, _index: number, all: readonly ChartSeries[]): ReactNode[] {
  const { key, color } = series;
  const strength = all.length > 1 ? 8 : 16;
  const fill = (
    <Area key={`${key}_area`} dataKey={key} fill={shade(color, strength)} curve={LINE.curve} />
  );
  return [fill, ...lines(series)];
}

/** A stack's band, from the running total under it to its own. Bands never overlap. */
function bands({ key, color }: ChartSeries): ReactNode[] {
  const top = `${key}${TOP}`;
  return [
    <Area
      key={`${key}_area`}
      dataKey={top}
      baseKey={`${key}${BASE}`}
      fill={shade(color, 32)}
      curve={LINE.curve}
    />,
    <Line key={key} dataKey={top} stroke={color} {...LINE} />,
  ];
}

/** Bklit's line chart with zero always on its y axis, which an area fills from. */
const areaChart: SeriesDrawing["chart"] = ({ reveal, ...plot }, children) => (
  <AreaChart {...plot} {...motionOf(reveal)} xLabelKey="label" style={{ height: "100%" }}>
    {children}
  </AreaChart>
);

/**
 * A line's x axis labels the buckets a bar chart's would, where it would (band-slots.ts): a line
 * chart puts each point in the middle of the band a bar chart of the same buckets draws its bar in.
 */
const lineXAxis = (labelSlot?: number): ReactNode => (
  <XAxis key="x" maxLabels={BAR_LABELS} labelSlot={labelSlot} />
);

export const SERIES_DRAWINGS: Readonly<Record<SeriesType, SeriesDrawing>> = {
  line: {
    chart: ({ reveal, ...plot }, children) => (
      <LineChart {...plot} {...motionOf(reveal)} xLabelKey="label" style={{ height: "100%" }}>
        {children}
      </LineChart>
    ),
    marks: lines,
    xAxis: lineXAxis,
    skeleton: <LinePlot />,
  },
  bar: barDrawing(false),
  stacked_bar: barDrawing(true),
  area: {
    chart: areaChart,
    marks: areas,
    xAxis: lineXAxis,
    skeleton: <LinePlot />,
  },
  stacked_area: {
    chart: areaChart,
    marks: bands,
    xAxis: lineXAxis,
    skeleton: <LinePlot />,
    stacks: true,
    unstacked: "line",
    rows: stackedRows,
  },
};

/** A bar chart, its bars side by side or stacked; the two share their axes and margins. */
function barDrawing(stacked: boolean): SeriesDrawing {
  return {
    chart: ({ reveal, data, margin, domainLines }, children) => (
      <BarChart
        data={data}
        margin={margin}
        domainLines={domainLines}
        {...motionOf(reveal, true)}
        xDataKey="label"
        className="h-full"
        stacked={stacked}
      >
        {children}
      </BarChart>
    ),
    marks: stacked ? segments : bars,
    xAxis: (labelSlot) => <BarXAxis key="x" maxLabels={BAR_LABELS} labelSlot={labelSlot} />,
    skeleton: <BarsPlot />,
    ...(stacked ? { stacks: true } : {}),
    horizontal: ({ reveal, data, margin, domainLines }, children) => (
      <HorizontalBarChart
        data={data}
        margin={margin}
        domainLines={domainLines}
        {...motionOf(reveal, true)}
        xDataKey="label"
        className="h-full"
        stacked={stacked}
      >
        {children}
      </HorizontalBarChart>
    ),
  };
}
