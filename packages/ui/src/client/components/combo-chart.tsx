// A combo chart on Bklit's bar chart: bars on the left axis, side by side, and lines over them on
// the right axis, each axis written as its first measure is, in steps that share one grid
// (data/combo-axes.ts). Over time a line curves; between categories it runs straight, dot to dot. It draws the current period only. A
// chart over time can mark the brand's events above their buckets, as a series chart does. Its
// legend leaves measures out of the chart and puts them back (legend-toggle.ts).
import type { AxisEnds, DatasetResult, Event } from "@dipper/core/browser";
import { curveMonotoneX } from "@visx/curve";
import { useMemo, type ReactElement, type ReactNode } from "react";
import {
  BandLine,
  BarChart,
  BarXAxis,
  Bar,
  FixedDomains,
  FadedSeries,
  Grid,
  ChartTooltip,
} from "@dipper/charts";
import { alignedAxes, extentOf } from "../data/combo-axes.ts";
import type { ComboData } from "../data/combo.ts";
import { seriesLegendId, type ChartSeries } from "../data/series.ts";
import { ChartLegend, type LegendItem } from "./chart-legend.tsx";
import { revealMotion, uncover, useDrawIn } from "./draw-in.tsx";
import { fadedKeys, useLegendToggle } from "./legend-toggle.ts";
import { EventMarkers, EventTooltip, MARKER_ROOM, useEventMarks } from "./event-markers.tsx";
import { DASHES } from "./series-types.tsx";
import { NO_DATA } from "./series-chart.tsx";
import { valueRow } from "./series-tooltip.ts";
import { domainsOf, LEFT, RIGHT, RIGHT_ROOM, sideAxis } from "./two-axes.tsx";

export interface ComboChartProps {
  /** The chart's name on its page, by which the page remembers it has drawn in (draw-in.tsx). */
  readonly id?: string | undefined;
  readonly data: ComboData;
  /** Events to mark, on a chart over time. The chart marks those in its own dates. */
  readonly events?: readonly Event[] | undefined;
  /** The days the chart's dataset shows, which bound the events it marks. */
  readonly dates?: DatasetResult["current"]["dates"] | undefined;
  /** Fixed ends for the left (bars) axis. */
  readonly yAxis?: AxisEnds | undefined;
  /** Fixed ends for the right (lines) axis. */
  readonly rightAxis?: AxisEnds | undefined;
}

/** As a series chart's margin, with room on the right for the lines' axis. */
const MARGIN = { top: 8, right: RIGHT_ROOM, bottom: 40, left: 56 };
/** With events, the top margin also fits a marker above the plot. */
const MARKED_MARGIN = { ...MARGIN, top: MARKER_ROOM };

/** Tells Bklit which scale a series is measured on. It builds one scale for each axis named. */
const onAxis = (series: readonly ChartSeries[], yAxisId: string) =>
  series.map(({ key, color }) => ({ dataKey: key, stroke: color, strokeWidth: 0, yAxisId }));

/** Both axes' steps, and their ends as Bklit takes them: one grid for the two (combo-axes.ts). */
function useAxes(
  data: ComboData,
  yAxis?: AxisEnds,
  rightAxis?: AxisEnds,
): {
  axes: ReturnType<typeof alignedAxes>;
  domains: Record<string, [number, number]>;
} {
  return useMemo(() => {
    const keys = (series: readonly ChartSeries[]) => series.map(({ key }) => key);
    const axes = alignedAxes(
      extentOf(data.rows, keys(data.bars)),
      extentOf(data.rows, keys(data.lines)),
      { left: yAxis, right: rightAxis },
    );
    return { axes, domains: domainsOf(axes) };
  }, [data, yAxis, rightAxis]);
}

/** Every measure by name: the bars beside a square, then the lines beside a line. */
function legendOf(data: ComboData): LegendItem[] {
  return [
    ...data.bars.map((s) => ({
      key: s.key,
      id: seriesLegendId(s),
      label: s.label,
      color: s.color,
    })),
    ...data.lines.map((s) => ({
      key: s.key,
      id: seriesLegendId(s),
      label: s.label,
      color: s.color,
      mark: s.stroke ?? ("line" as const),
    })),
  ];
}

/** A measure's line over the bars. */
function lineOf({ key, color, stroke }: ChartSeries, time: boolean, reveal: number): ReactElement {
  return (
    // Monotone, so a line between buckets never overshoots past their values.
    <BandLine
      key={key}
      valueKey={key}
      yAxisId={RIGHT}
      stroke={color}
      curve={time ? curveMonotoneX : undefined}
      dashArray={stroke === undefined ? undefined : DASHES[stroke]}
      dots={!time}
      reveal={uncover(reveal)}
    />
  );
}

export function ComboChart({
  id,
  data,
  events,
  dates = null,
  yAxis,
  rightAxis,
}: ComboChartProps): ReactNode {
  const reveal = useDrawIn(id);
  const marked = useEventMarks(events, data, dates);
  const scales = useMemo(() => [...onAxis(data.bars, LEFT), ...onAxis(data.lines, RIGHT)], [data]);
  const { axes, domains } = useAxes(data, yAxis, rightAxis);
  const items = useMemo(() => legendOf(data), [data]);
  const legend = useLegendToggle(items);
  if (data.rows.length === 0) {
    return NO_DATA;
  }
  // The measures the legend leaves in the chart. Both axes keep the steps of them all.
  const shown = ({ key }: ChartSeries): boolean => !legend.hidden.has(key);
  return (
    <div className="flex h-full flex-col gap-2">
      <ChartLegend items={items} toggle={legend} />
      <div className="min-h-0 flex-1">
        <FixedDomains value={domains}>
          <FadedSeries value={fadedKeys(legend, items)}>
            <BarChart
              data={data.rows}
              margin={marked.length === 0 ? MARGIN : MARKED_MARGIN}
              domainLines={scales}
              aspectRatio=""
              {...revealMotion(reveal, true)}
              xDataKey="label"
              className="h-full"
            >
              <Grid key="grid" horizontal rowTickValues={axes.left.ticks} />
              {data.bars.filter(shown).map(({ key, color }) => (
                <Bar key={key} dataKey={key} yAxisId={LEFT} fill={color} animate={reveal > 0} />
              ))}
              {data.lines.filter(shown).map((line) => lineOf(line, data.time, reveal))}
              <BarXAxis key="x" maxLabels={8} />
              {sideAxis(data.bars[0], LEFT, axes.left)}
              {sideAxis(data.lines[0], RIGHT, axes.right)}
              <ChartTooltip
                key="tooltip"
                // The hovered bucket's values: every bar, then every line.
                rows={(point) =>
                  data.series.filter(shown).map((s) => valueRow(s.label, s.color, point[s.key], s))
                }
              >
                {marked.length === 0 ? undefined : <EventTooltip marks={marked} />}
              </ChartTooltip>
              {marked.length === 0 ? null : <EventMarkers key="events" marks={marked} />}
            </BarChart>
          </FadedSeries>
        </FixedDomains>
      </div>
    </div>
  );
}
