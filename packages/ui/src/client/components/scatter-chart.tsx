// A scatter plot on Bklit: one point per row at two numbers, colored by group. Neither axis is
// forced to start at zero, and hovering picks the nearest point. Either axis can be logarithmic
// (concept/apps.md#components). It can draw reference lines on
// either axis and a trendline over its points (scatter-overlays.tsx). Its legend leaves groups
// out of the plot and puts them back (legend-toggle.ts), and neither axis moves as it does.
import { useMemo, type ReactNode } from "react";
import { FixedDomains, LogAxes } from "../charts/fixed-domains.tsx";
import { FadedSeries } from "../charts/series-fade.tsx";
import { fewLogTicks } from "../charts/log-ticks.ts";
import { Grid } from "../charts/grid.tsx";
import { Scatter, ScatterChart as BklitScatterChart } from "../charts/scatter-chart.tsx";
import { ChartTooltip } from "../charts/tooltip/chart-tooltip.tsx";
import type { TooltipRow } from "../charts/tooltip/tooltip-content.tsx";
import { XAxis } from "../charts/x-axis.tsx";
import { YAxis } from "../charts/y-axis.tsx";
import { columnLabel, formatNumber, formatTick } from "../data/format.ts";
import { NO_OVERLAYS, type ScatterOverlays } from "../data/scatter-overlays.ts";
import type { ScatterAxis, ScatterData } from "../data/scatter.ts";
import { ChartLegend } from "./chart-legend.tsx";
import { revealMotion, useDrawIn } from "./draw-in.tsx";
import { fadedKeys, useLegendToggle } from "./legend-toggle.ts";
import { ReferenceLabels, referenceLines } from "./reference-lines.tsx";
import {
  overlayLabels,
  overlayMarks,
  OverlayNote,
  overlaySummary,
  domainsOf,
} from "./scatter-overlays.tsx";

/** As a series chart's, with room on the right for half of the last x label. */
const MARGIN = { top: 8, right: 16, bottom: 40, left: 56 };

/** The most labels a logarithmic y axis takes. */
const MOST_Y_TICKS = 6;

const tick = (value: number, axis: ScatterAxis): string =>
  formatTick(value, axis.column.format, axis.format);

interface ScatterChartProps {
  /** The chart's name on its page, by which the page remembers it has drawn in (draw-in.tsx). */
  readonly id?: string | undefined;
  readonly data: ScatterData;
  /** The reference lines and trendline to draw over the points. */
  readonly overlays?: ScatterOverlays | undefined;
}

export function ScatterChart({ id, data, overlays = NO_OVERLAYS }: ScatterChartProps): ReactNode {
  const { rows, groups, x, y } = data;
  const reveal = useDrawIn(id);
  const { domains, log, yTicks } = useAxes(data, overlays);
  const items = useMemo(() => groups.map((group) => ({ ...group, id: group.label })), [groups]);
  const legend = useLegendToggle(items);
  const fitted = useFitted(groups);
  if (rows.length === 0) {
    return <p className="text-sm text-fg-2">No points with both values.</p>;
  }
  const summary = summaryOf(data, overlays);
  return (
    <div className="flex h-full flex-col gap-2">
      <ChartLegend items={items} toggle={legend} />
      {log.y ? <p className="text-xs text-fg-2">{columnLabel(y.column)} (log scale)</p> : null}
      <div className="min-h-0 flex-1" role="img" aria-label={summary}>
        <FixedDomains value={domains}>
          <LogAxes value={log}>
            <FadedSeries value={fadedKeys(legend, groups)}>
              <BklitScatterChart
                data={rows}
                domainLines={fitted}
                margin={MARGIN}
                xDataKey="x"
                xLabelKey="label"
                aspectRatio=""
                {...revealMotion(reveal)}
                style={{ height: "100%" }}
              >
                <Grid horizontal numTicksRows={4} rowTickValues={yTicks} />
                {points(groups, legend.hidden, reveal > 0)}
                {referenceLines(overlays.y)}
                {overlayMarks(overlays)}
                <XAxis format={(at) => tick(at, x)} yieldToHover={false} />
                <YAxis numTicks={4} tickValues={yTicks} formatValue={(value) => tick(value, y)} />
                <ChartTooltip
                  showDatePill={false}
                  showCrosshair={false}
                  showDots={false}
                  rows={(point) => tooltipRows(data, point)}
                />
                {overlays.y.length === 0 ? null : <ReferenceLabels marks={overlays.y} />}
                {overlayLabels(overlays)}
              </BklitScatterChart>
            </FadedSeries>
          </LogAxes>
        </FixedDomains>
      </div>
      <XTitle data={data} />
      <OverlayNote note={overlays.note} />
    </div>
  );
}

/** Every group as the y axis is fitted to it, drawn or not: leaving one out moves no point. */
function useFitted(groups: ScatterData["groups"]) {
  return useMemo(
    () => groups.map(({ key, color }) => ({ dataKey: key, stroke: color, strokeWidth: 0 })),
    [groups],
  );
}

/** The points of each group the legend leaves in the plot. */
function points(
  groups: ScatterData["groups"],
  hidden: ReadonlySet<string>,
  drawIn: boolean,
): ReactNode[] {
  return groups
    .filter(({ key }) => !hidden.has(key))
    .map((group) => (
      <Scatter
        key={group.key}
        dataKey={group.key}
        fill={group.color}
        radius={4}
        strokeWidth={0}
        inactiveOpacity={0.35}
        inactiveBlur={0}
        animate={drawIn}
      />
    ));
}

/** The ends the plot fixes for its axes, which of them are logarithmic, and such a y's labels. */
function useAxes(data: ScatterData, overlays: ScatterOverlays) {
  const domains = useMemo(() => domainsOf(data, overlays), [data, overlays]);
  const log = useMemo(
    () => ({ x: data.logX === true, y: data.logY === true }),
    [data.logX, data.logY],
  );
  // A logarithmic y labels and rules powers of ten, in place of the round steps Bklit picks.
  const yTicks = useMemo(
    () =>
      log.y && domains["y"] !== undefined ? fewLogTicks(domains["y"], MOST_Y_TICKS) : undefined,
    [domains, log.y],
  );
  return { domains, log, yTicks };
}

/** What x is, under the plot, with how it is spaced when that isn't evenly, or why it is. */
function XTitle({ data }: { readonly data: ScatterData }): ReactNode {
  return (
    <>
      <p className="text-center text-xs text-fg-2">
        {columnLabel(data.x.column)}
        {data.logX === true ? " (log scale)" : null}
      </p>
      <OverlayNote note={data.note} />
    </>
  );
}

/** What the plot draws, for a screen reader. */
function summaryOf(data: ScatterData, overlays: ScatterOverlays): string {
  return [
    `${columnLabel(data.y.column)} by ${columnLabel(data.x.column)}`,
    `${String(data.rows.length)} points`,
    ...(data.logX === true ? ["logarithmic x axis"] : []),
    ...(data.logY === true ? ["logarithmic y axis"] : []),
    ...overlaySummary(overlays),
  ].join(", ");
}

/** The hovered point's two values, in its group's color, then the fields its tooltip adds. */
export function tooltipRows(
  data: ScatterData,
  point: Readonly<Record<string, unknown>>,
): TooltipRow[] {
  const group = data.groups.find((g) => typeof point[g.key] === "number");
  const color = group?.color ?? "";
  const written = (value: unknown, axis: ScatterAxis): string =>
    typeof value === "number" ? formatNumber(value, axis.column.format, axis.format) : "–";
  return [
    { label: columnLabel(data.x.column), color, value: written(point["x"], data.x) },
    { label: columnLabel(data.y.column), color, value: written(point[group?.key ?? ""], data.y) },
    ...(data.extras ?? []).map(({ key, label }) => {
      const value = point[key];
      return { label, color: "", value: typeof value === "string" ? value : "–" };
    }),
  ];
}
