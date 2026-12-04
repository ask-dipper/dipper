// What a scatter plot draws over its points (concept/apps.md#reference-lines, #trendlines): a
// dashed vertical line at each of its x axis's reference lines, with what each is at its top, and
// its trendline. Its y axis's reference lines are a series chart's (reference-lines.tsx).
import { scaleLinear } from "@visx/scale";
import { useId, type ReactNode } from "react";
import { chartCssVars, useChartStable } from "../charts/chart-context.tsx";
import { logDomain } from "../charts/log-ticks.ts";
import type { XModel } from "../charts/x-model.ts";
import type { ReferenceMark } from "../data/reference-lines.ts";
import type { ScatterOverlays } from "../data/scatter-overlays.ts";
import type { ScatterData } from "../data/scatter.ts";
import type { XY } from "../data/trendline.ts";

/** The height a line's text needs, in pixels: each x line's text has a row of its own. */
const TEXT_HEIGHT = 14;
/** The gap between a line and its text. */
const GAP = 4;

/**
 * The x axis's ends when it has reference lines: round numbers that hold every point and every
 * line, or on a logarithmic axis the smallest and largest of them. Without lines Bklit fits the
 * axis to the points itself.
 */
function xDomainOf(
  { rows, logX = false }: ScatterData,
  marks: readonly ReferenceMark[],
): Record<string, [number, number]> {
  if (marks.length === 0) {
    return NO_DOMAINS;
  }
  const values = [
    ...rows.map((row) => row["x"]).filter((x) => typeof x === "number"),
    ...marks.map((mark) => mark.value),
    // A logarithmic axis has no place for zero or less, so such a line can't stretch it.
  ].filter((value) => !logX || value > 0);
  const ends = [Math.min(...values), Math.max(...values)];
  const [low = 0, high = 0] = logX
    ? ends
    : scaleLinear<number>({ domain: ends, nice: true }).domain();
  return { x: [low, high] };
}

/**
 * A logarithmic y axis's ends: the powers of ten that hold every point and every line. A linear
 * one Bklit fits itself.
 */
function yDomainOf(
  { rows, groups, logY = false }: ScatterData,
  marks: readonly ReferenceMark[],
): Record<string, [number, number]> {
  const domain = logY
    ? logDomain([
        ...rows.flatMap((row) =>
          groups.map((group) => row[group.key]).filter((y) => typeof y === "number"),
        ),
        ...marks.map((mark) => mark.value),
      ])
    : undefined;
  return domain === undefined ? NO_DOMAINS : { y: domain };
}

/** The ends the plot fixes for its axes, in place of the ones Bklit fits to the points. */
export function domainsOf(
  data: ScatterData,
  overlays: Pick<ScatterOverlays, "x" | "y">,
): Record<string, [number, number]> {
  return { ...xDomainOf(data, overlays.x), ...yDomainOf(data, overlays.y) };
}

/** Where a number sits across a scatter plot, whose x is always a number. */
function numberAt(x: XModel): (value: number) => number {
  return x.kind === "number" ? (value) => x.scale(value) : () => 0;
}

const NO_DOMAINS: Record<string, [number, number]> = {};

interface XLinesProps {
  readonly marks: readonly ReferenceMark[];
}

/** A dashed line up the plot at each mark, over the points. */
function XReferenceLines({ marks }: XLinesProps): ReactNode {
  const { x: model, innerHeight } = useChartStable();
  const xAt = numberAt(model);
  return (
    <g aria-hidden="true" pointerEvents="none">
      {marks.map((mark) => {
        const x = xAt(mark.value);
        return (
          <line
            key={mark.key}
            data-reference-line={mark.key}
            stroke={mark.color}
            strokeDasharray="4,4"
            strokeWidth={1}
            x1={x}
            x2={x}
            y1={0}
            y2={innerHeight}
          />
        );
      })}
    </g>
  );
}

XReferenceLines.displayName = "XReferenceLines";

/**
 * What each x line is, at its top: on the side of the line with more room, and one row down for
 * each line before it, so two texts never overlap.
 */
function XReferenceLabels({ marks }: XLinesProps): ReactNode {
  const { x: model, innerWidth } = useChartStable();
  const xAt = numberAt(model);
  return marks.map((mark, row) => {
    const x = xAt(mark.value);
    const left = x > innerWidth / 2;
    return (
      <text
        key={mark.key}
        data-reference-label={mark.key}
        x={left ? x - GAP : x + GAP}
        y={TEXT_HEIGHT * (row + 1) - GAP}
        textAnchor={left ? "end" : "start"}
        className="text-xs font-medium"
        fill={mark.color}
        stroke="var(--chart-background)"
        strokeWidth={3}
        strokeLinejoin="round"
        paintOrder="stroke"
        pointerEvents="none"
      >
        <title>{mark.hint}</title>
        {mark.text}
      </text>
    );
  });
}

XReferenceLabels.displayName = "XReferenceLabels";
// Bklit draws it after the hover layer, as it does the y lines' texts.
XReferenceLabels.__isPostOverlay = true;

interface TrendlineProps {
  readonly points: readonly XY[];
}

/** The trendline: a solid line through its places, cut off at the plot's edges. */
function TrendlinePath({ points }: TrendlineProps): ReactNode {
  const { x: model, yScale, innerWidth, innerHeight } = useChartStable();
  const xAt = numberAt(model);
  const clip = useId();
  const path = points
    .map(({ x, y }) => [xAt(x), yScale(y)])
    // A logarithmic axis has no place for a line's value at or below zero.
    .filter((place) => place.every(Number.isFinite))
    .map((place) => place.join(","))
    .join(" ");
  return (
    <g aria-hidden="true" pointerEvents="none">
      <clipPath id={clip}>
        <rect width={Math.max(0, innerWidth)} height={Math.max(0, innerHeight)} />
      </clipPath>
      <polyline
        data-trendline=""
        clipPath={`url(#${clip})`}
        points={path}
        fill="none"
        stroke={chartCssVars.foregroundMuted}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </g>
  );
}

TrendlinePath.displayName = "TrendlinePath";

/** The chart's children that draw the overlays, over its points. */
export function overlayMarks(overlays: ScatterOverlays): ReactNode[] {
  return [
    ...(overlays.trend === undefined
      ? []
      : [<TrendlinePath key="trend" points={overlays.trend.points} />]),
    ...(overlays.x.length === 0 ? [] : [<XReferenceLines key="x-lines" marks={overlays.x} />]),
  ];
}

/** The x lines' texts, which the chart draws last. */
export function overlayLabels(overlays: ScatterOverlays): ReactNode[] {
  return overlays.x.length === 0 ? [] : [<XReferenceLabels key="x-labels" marks={overlays.x} />];
}

/** Why the plot's trendline isn't drawn, under the plot. */
export function OverlayNote({ note }: { readonly note: string | undefined }): ReactNode {
  return note === undefined ? null : (
    <p role="status" className="text-xs text-fg-2">
      {note}
    </p>
  );
}

/** What the plot draws over its points, for a screen reader: its trendline, then each line. */
export function overlaySummary(overlays: ScatterOverlays): string[] {
  return [
    ...(overlays.trend === undefined ? [] : [overlays.trend.name.toLowerCase()]),
    ...[...overlays.x, ...overlays.y].map((mark) => mark.hint),
  ];
}
