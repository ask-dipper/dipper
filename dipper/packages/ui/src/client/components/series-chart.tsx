// Series charts on Bklit, each type drawn as kinds/series-types.tsx says. A dataset with a
// comparison also draws the comparison period in the same color, faded (and dashed on a line or
// an area), lined up by bucket order. A stack draws the current period only, with both periods' totals in
// its tooltip. A chart over time can mark the brand's events above their buckets. Horizontal bars
// take another frame around the same marks (series-frame.tsx). A chart in an app can draw
// reference lines across its plot, and layers from other data (layer-marks.tsx). A line chart can read some of its measures off a second axis
// on the right (right-axis.tsx). Its legend leaves series out of the chart and puts them back
// (legend-toggle.ts), and the value axis holds still as it does.
import {
  minutesOf,
  percentStackProblem,
  type AxisAt,
  type DatasetResult,
  type Event,
  type LineAt,
  type SeriesType,
  referenceMarks,
  COMPARISON,
  HIGH,
  seriesLegendId,
  type ChartData,
  type ChartSeries,
  stackOf,
} from "@dipper/core/browser";
import { isValidElement, useMemo, type ReactNode } from "react";
import { FixedDomains, FadedSeries, rangeOf, type TooltipRow, type XKind } from "@dipper/charts";
import { formatTick } from "../data/format.ts";
import { withDepth } from "../data/depth.ts";
import { percentRows, TOP } from "../data/stack.ts";
import { ChartNote } from "./chart-note.tsx";
import { ChartLegend, type LegendItem } from "./chart-legend.tsx";
import { useDrawIn } from "./draw-in.tsx";
import { MARKER_ROOM, useEventMarks } from "./event-markers.tsx";
import {
  layerBands,
  layerDomains,
  layerItems,
  layerKeys,
  layerLines,
  layerRows,
} from "./layer-marks.tsx";
import { fadedKeys, useLegendToggle } from "./legend-toggle.ts";
import { sided, stackRows, tooltipRows } from "./series-tooltip.ts";
import { domainLinesOf, faded, SERIES_DRAWINGS, type SeriesDrawing } from "./series-types.tsx";
import { ReferenceLabels, referenceLines } from "./reference-lines.tsx";
import { useTwoAxes, type ValueAxes } from "./right-axis.tsx";
import { PointTooltip } from "./ask-about-point.tsx";
import { frameOf, type SeriesFrame } from "./series-frame.tsx";
import { useYDomain } from "./shared-scales.tsx";
import { drawnExtent } from "../data/y-scale.ts";
import { LEFT, RIGHT_ROOM } from "./two-axes.tsx";

export interface SeriesChartProps {
  /** The chart's name on its page, by which the page remembers it has drawn in (draw-in.tsx). */
  readonly id?: string | undefined;
  readonly kind: SeriesType;
  readonly data: ChartData;
  /** The comparison period's dates, such as "Jan 5 – Feb 1, 2026", when there is one. */
  readonly comparisonLabel?: string | undefined;
  /** Events to mark, on a chart over time. The chart marks those in its own dates. */
  readonly events?: readonly Event[] | undefined;
  /** The days the chart's dataset shows, which bound the events it marks. */
  readonly dates?: DatasetResult["current"]["dates"] | undefined;
  /** Bars only: categories down the left side, with bars running right. It marks no events. */
  readonly horizontal?: boolean | undefined;
  /** Stacked charts only: normalizes each bucket to 100% on a 0%–100% value axis. */
  readonly percent?: boolean | undefined;
  /** The reference lines the chart sets. */
  readonly referenceLines?: readonly LineAt<number>[] | undefined;
  /** True when rows are missing past the row limit: no average or median is drawn of the rest. */
  readonly truncated?: boolean | undefined;
  /** The value axis' ends, or the scale it shares with the page's other charts (shared-scales.tsx). */
  readonly yAxis?: AxisAt<number> | undefined;
  /** Fixed ends for the right axis on a dual-axis line chart. */
  readonly rightAxis?: AxisAt<number> | undefined;
}

/**
 * Bklit sets date labels in the bottom 28px, and centers each y label on its line, so the bottom
 * margin also fits half of the lowest y label ("$0") above the dates.
 */
const MARGIN = { top: 8, right: 8, bottom: 40, left: 56 };
/** With events, the top margin also fits a marker above the plot. */
const MARKED_MARGIN = { ...MARGIN, top: MARKER_ROOM };

/** With a right axis, the right margin fits its labels. */
const TWO_AXES_MARGIN = { ...MARGIN, right: RIGHT_ROOM };
const MARKED_TWO_AXES_MARGIN = { ...MARKED_MARGIN, right: RIGHT_ROOM };

/** The chart's margin: one of four that never change, so Bklit keeps what it worked out from it. */
function marginOf(marked: boolean, twoAxes: boolean) {
  if (twoAxes) {
    return marked ? MARKED_TWO_AXES_MARGIN : TWO_AXES_MARGIN;
  }
  return marked ? MARKED_MARGIN : MARGIN;
}

/** A series on the chart's one axis, whatever axis its data names. */
const onOneAxis = ({ axis: _, ...series }: ChartSeries): ChartSeries => series;

/** No axis has fixed ends: Bklit fits the chart's one axis to its values. */
const FITTED: ValueAxes["domains"] = {};
/** Fixed 0%–100% domain for 100% stacked charts. */
const PERCENT_DOMAIN: ValueAxes["domains"] = { [LEFT]: [0, 1] };

/**
 * A line chart's two axes when it has them. Otherwise the chart's one axis, the first series': a
 * chart's measures share one scale.
 */
function axesOf(
  twoAxes: ValueAxes | undefined,
  frame: SeriesFrame,
  series: readonly ChartSeries[],
  domains: ValueAxes["domains"],
  percent: boolean,
): ValueAxes {
  if (twoAxes !== undefined) {
    return twoAxes;
  }
  const first = series[0];
  const axis = (
    <frame.ValueAxis
      key="y"
      numTicks={4}
      formatValue={(value) =>
        percent
          ? formatTick(value, "percent")
          : formatTick(value, first?.column.format, first?.format)
      }
    />
  );
  return { domains, grid: frame.grid, axes: [axis], series: series.map(onOneAxis) };
}

/** The room a label with a time of day needs, such as "Nov 14, 12:30 PM", in pixels. */
const CLOCK_LABEL_SLOT = 128;
/** The room a date with its year needs, such as "Nov 14, 2026", in pixels. */
const DATE_LABEL_SLOT = 96;

/**
 * Dates get room for their year, and buckets shorter than a day for their time, so an axis writes
 * fewer of them rather than cutting each short.
 */
function labelSlotOf({ granularity = "", time }: ChartData): number | undefined {
  if (granularity === "second" || minutesOf(granularity) !== undefined) {
    return CLOCK_LABEL_SLOT;
  }
  return time ? DATE_LABEL_SLOT : undefined;
}

/** A time axis places its buckets by date; any other gives each a band, in order. */
const xKindOf = (data: ChartData): XKind => (data.time ? "time" : "category");

/** What a chart with no rows says in its place. */
export const NO_DATA = <p className="text-body text-fg-2">No data for these dates.</p>;

export function SeriesChart(props: SeriesChartProps): ReactNode {
  const { kind, data, events, dates = null } = props;
  const horizontal = isHorizontal(kind, props.horizontal);
  const marked = useEventMarks(events, data, dates, horizontal);
  const { drawing, baseRows, rows: drawn, percent, note } = useSeriesDrawing(props);
  const reveal = useDrawIn(props.id);
  const twoAxes = useTwoAxes(kind === "line", data, props.yAxis, props.rightAxis);
  const stacked = drawing.stacks === true;
  const reference = useReference(props, { horizontal, stacked, percent, axes: twoAxes ? 2 : 1 });
  const domains = useFixedDomains(props, { drawn, stacked, percent, reference, twoAxes });
  const { items, legend } = useSeriesLegend(props, twoAxes, stacked);
  const plotted = usePlotted(drawing, data, baseRows, drawn, legend.hidden);
  if (data.rows.length === 0) {
    return NO_DATA;
  }
  const frame = frameOf(drawing, horizontal, labelSlotOf(data));
  const scales = axesOf(
    twoAxes,
    frame,
    withDepth(kind, { ...data, rows: drawn }),
    domains,
    percent,
  );
  const marks = [
    ...layerBands(data.layers),
    ...scales.series.flatMap((series, index, all) => drawing.marks(series, index, all, reveal > 0)),
    ...layerLines(data.layers, drawing.horizontal !== undefined),
  ].filter(drawnIn(legend.hidden));
  const children = [
    scales.grid,
    ...marks,
    ...referenceLines(reference),
    frame.xAxis,
    ...scales.axes,
    ...overlays(marked, reference, {
      showCrosshair: frame.crosshair,
      rows: rowsOf({ ...data, series: scales.series }, stacked, percent, legend.hidden),
    }),
  ];
  const plot = {
    data: plotted,
    margin: marginOf(marked !== undefined, twoAxes !== undefined),
    reveal,
    xKind: xKindOf(data),
    domainLines: [...domainLinesOf(drawing, scales.series), ...layerDomains(data.layers)],
  };
  return (
    <div className="flex h-full flex-col gap-2">
      <ChartLegend items={items} toggle={legend} />
      <div className="min-h-0 flex-1">
        <FixedDomains value={scales.domains}>
          <FadedSeries value={fadedKeys(legend, items, ["", TOP, HIGH])}>
            {frame.chart(plot, children)}
          </FadedSeries>
        </FixedDomains>
      </div>
      <ChartNote note={noteOf(note, data.gaps)} />
    </div>
  );
}

/** Why the chart isn't drawn as asked, and which of its layers it leaves out. */
const noteOf = (note: string | undefined, gaps: readonly string[] = []): string | undefined =>
  note === undefined && gaps.length === 0
    ? undefined
    : [...(note === undefined ? [] : [note]), ...gaps].join(" ");

function useSeriesDrawing({ kind, data, percent }: SeriesChartProps): ResolvedDrawing {
  return useMemo(() => drawingOf(kind, data, percent === true), [kind, data, percent]);
}

/** What draws over the marks: the tooltip, the events' markers, and the reference lines' labels. */
function overlays(
  marked: ReturnType<typeof useEventMarks>,
  reference: ReturnType<typeof useReference>,
  tooltip: {
    showCrosshair: boolean;
    rows: (point: Readonly<Record<string, unknown>>) => TooltipRow[];
  },
): ReactNode[] {
  return [
    <PointTooltip key="tooltip" at={marked?.at} {...tooltip}>
      {marked?.tooltip}
    </PointTooltip>,
    marked?.icons,
    ...(reference.length === 0 ? [] : [<ReferenceLabels key="reference" marks={reference} />]),
  ];
}

/**
 * The value axis the chart's y_axis fixes, from the values it draws (shared-scales.tsx). A chart
 * with a right axis takes none, as the check requires. The same object while the ends are, so the
 * chart keeps the scales it worked out.
 */
function useFixedDomains(
  { id, data, yAxis }: SeriesChartProps,
  {
    drawn,
    stacked,
    percent,
    reference,
    twoAxes,
  }: {
    drawn: readonly Record<string, unknown>[];
    stacked: boolean;
    percent: boolean;
    reference: readonly { value: number }[];
    twoAxes: ValueAxes | undefined;
  },
): ValueAxes["domains"] {
  const axis = twoAxes === undefined && !percent ? yAxis : undefined;
  const entry = useMemo(() => {
    if (axis === undefined) {
      return undefined;
    }
    const { min, max } = rangeOf(drawn, layerKeys(data.layers));
    const levels = [min, max, ...reference.map(({ value }) => value)];
    return { ...axis, extent: drawnExtent(drawn, data.series, { stacked, levels }) };
  }, [axis, drawn, data.series, data.layers, stacked, reference]);
  const [low, high] = useYDomain(id, entry) ?? [];
  return useMemo(() => {
    if (percent) {
      return PERCENT_DOMAIN;
    }
    return low === undefined || high === undefined ? FITTED : { [LEFT]: [low, high] };
  }, [percent, low, high]);
}

/**
 * The chart's reference lines. They cross an upright plot with one axis only: the check refuses
 * them on horizontal bars, on a line chart with a right axis, and on 100% stacked charts.
 */
function useReference(
  { referenceLines: asked, data, truncated }: SeriesChartProps,
  {
    horizontal,
    stacked,
    percent,
    axes,
  }: { horizontal: boolean; stacked: boolean; percent: boolean; axes: number },
) {
  const none = horizontal || axes > 1 || percent;
  return useMemo(
    () =>
      referenceMarks(none ? undefined : asked, data, {
        truncated: truncated === true,
        stacked,
      }),
    [none, asked, data, truncated, stacked],
  );
}

/** Whether the chart is drawn horizontal: when asked for, and its type can be, as only bars can. */
function isHorizontal(kind: SeriesType, asked: boolean | undefined): boolean {
  return asked === true && SERIES_DRAWINGS[kind].horizontal !== undefined;
}

interface ResolvedDrawing {
  readonly drawing: SeriesDrawing;
  /** The unstacked (or percent-normalized) rows before `drawing.rows` computes area stack bands. */
  readonly baseRows: Record<string, unknown>[];
  readonly rows: Record<string, unknown>[];
  readonly percent: boolean;
  readonly note?: string;
}

function resolved(
  drawing: SeriesDrawing,
  series: readonly ChartSeries[],
  baseRows: Record<string, unknown>[],
  percent: boolean,
  note?: string,
): ResolvedDrawing {
  const rows = drawing.rows?.(series, baseRows) ?? baseRows;
  return { drawing, baseRows, rows, percent, ...(note === undefined ? {} : { note }) };
}

/**
 * How the chart is drawn, and the rows it draws: as its type says, or unstacked (as bars side by
 * side, or as a stacked area's plain lines) when its series can't stack, or normalized to 100%
 * when `askPercent` is set and all values are non-negative.
 */
function drawingOf(
  kind: SeriesType,
  { series, rows }: ChartData,
  askPercent: boolean,
): ResolvedDrawing {
  const drawing = SERIES_DRAWINGS[kind];
  if (drawing.stacks !== true) {
    return resolved(drawing, series, rows, false);
  }
  const stack = stackOf(series);
  if (!stack.stacked) {
    const unstacked = SERIES_DRAWINGS[drawing.unstacked ?? "bar"];
    return resolved(unstacked, series, rows, false, stack.reason);
  }
  const problem = askPercent
    ? percentStackProblem(
        rows,
        series.map((s) => s.key),
      )
    : undefined;
  return askPercent && problem === undefined
    ? resolved(drawing, series, percentRows(series, rows), true)
    : resolved(drawing, series, rows, false, problem);
}

/**
 * The rows the chart draws: its own, or a stack it draws itself restacked without the series its
 * legend leaves out, so the rest settle onto zero. Uses `baseRows` so 100% stacked areas restack
 * normalized shares rather than raw values.
 */
function usePlotted(
  drawing: SeriesDrawing,
  data: ChartData,
  baseRows: Record<string, unknown>[],
  drawn: Record<string, unknown>[],
  hidden: ReadonlySet<string>,
): Record<string, unknown>[] {
  return useMemo(() => {
    if (drawing.rows === undefined || hidden.size === 0) {
      return drawn;
    }
    const shown = data.series.filter(({ key }) => !hidden.has(key));
    return drawing.rows(data.series, baseRows, shown);
  }, [drawing, data.series, baseRows, drawn, hidden]);
}

/** Whether the chart draws a mark: one of a legend item it leaves out, or that item's fill, isn't. */
const drawnIn =
  (hidden: ReadonlySet<string>) =>
  (mark: ReactNode): boolean =>
    !isValidElement(mark) || !hidden.has((mark.key ?? "").replace(/_area$/, ""));

/**
 * Writes the hovered bucket's rows, of the series and layers the legend leaves in the chart. A date
 * that only a layer has holds none of the series.
 */
function rowsOf(
  { series: all, layers }: Pick<ChartData, "series" | "layers">,
  stacked: boolean,
  percent: boolean,
  hidden: ReadonlySet<string>,
) {
  return (point: Readonly<Record<string, unknown>>): TooltipRow[] => {
    const series = all.filter(({ key }) => key in point);
    const shown = series.filter(({ key }) => !hidden.has(key));
    const own = stacked
      ? stackRows(shown, point, percent ? series : undefined)
      : tooltipRows(series, point, hidden);
    return [...own, ...layerRows(layers, point, hidden)];
  };
}

/** The chart's legend items and toggle state, tracked by series identity across data changes. */
function useSeriesLegend(
  { data, comparisonLabel }: SeriesChartProps,
  twoAxes: ValueAxes | undefined,
  stacked: boolean,
) {
  const items = useMemo(
    () => [
      ...legendItems(
        twoAxes?.series ?? data.series.map(onOneAxis),
        stacked ? undefined : comparisonLabel,
      ),
      ...layerItems(data.layers),
    ],
    [twoAxes, data.series, data.layers, stacked, comparisonLabel],
  );
  return { items, legend: useLegendToggle(items) };
}

/** Each series, then the comparison period of each series that has one. */
function legendItems(series: readonly ChartSeries[], comparisonLabel?: string): LegendItem[] {
  const items = series.map((s) => ({
    key: s.key,
    id: seriesLegendId(s),
    label: sided(s.label, s),
    color: s.color,
    mark: s.stroke,
  }));
  if (comparisonLabel === undefined) {
    return items;
  }
  const compared = series
    .filter((s) => s.comparisonKey !== undefined)
    .map((s) => ({
      key: `${s.key}${COMPARISON}`,
      id: seriesLegendId(s, true),
      label: series.length === 1 ? comparisonLabel : sided(`${s.label}, ${comparisonLabel}`, s),
      color: faded(s.color),
    }));
  return [...items, ...compared];
}
