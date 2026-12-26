// A chart's layers (concept/apps.md#chart-layers): each one's shaded band under the chart's own
// marks and its dashed line over them, its place in the legend, and its values in the tooltip. The
// dates a layer marks draw with the chart's events (event-markers.tsx).
import { CUSTOM_CALCULATION, HIGH, LOW, type ChartLayer } from "@dipper/core/browser";
import { Area, BandLine, Line, type LineConfig, type TooltipRow } from "@dipper/charts";
import { curveMonotoneX } from "@visx/curve";
import type { ReactNode } from "react";
import { formatNumber } from "../data/format.ts";
import type { LegendItem } from "./chart-legend.tsx";

const NONE: readonly ChartLayer[] = [];

/** The layer's name, marked when a Python function worked it out. */
export const sourced = ({ label, ungoverned }: ChartLayer): string =>
  ungoverned ? `${label} · ${CUSTOM_CALCULATION}` : label;

const plotted = (layers: readonly ChartLayer[] = NONE): ChartLayer[] =>
  layers.filter(({ line, band }) => line || band);

/** The keys of the values a layer draws on the value axis. */
const keysOf = ({ key, line, band }: ChartLayer): string[] => [
  ...(line ? [key] : []),
  ...(band ? [`${key}${LOW}`, `${key}${HIGH}`] : []),
];

export const layerKeys = (layers?: readonly ChartLayer[]): string[] =>
  plotted(layers).flatMap(keysOf);

/** What fits the value axis to the layers too. They draw nothing. */
export const layerDomains = (layers?: readonly ChartLayer[]): LineConfig[] =>
  layerKeys(layers).map((dataKey) => ({ dataKey, stroke: "transparent", strokeWidth: 0 }));

/** A layer's shade of its color, pale enough that the chart's marks read over it. */
const shade = (color: string): string => `color-mix(in oklab, ${color} 18%, transparent)`;

export function layerBands(layers?: readonly ChartLayer[]): ReactNode[] {
  return plotted(layers)
    .filter(({ band }) => band)
    .map(({ key, color }) => (
      <Area
        key={`${key}_area`}
        dataKey={`${key}${HIGH}`}
        baseKey={`${key}${LOW}`}
        fill={shade(color)}
        curve={curveMonotoneX}
      />
    ));
}

const DASHES = "7 6";

/** Bars give each row a band, which a line over them crosses at its middle. */
export function layerLines(
  layers: readonly ChartLayer[] | undefined,
  onBars: boolean,
): ReactNode[] {
  const Mark = onBars ? BandLine : Line;
  return plotted(layers)
    .filter(({ line }) => line)
    .map(({ key, color }) => (
      <Mark key={key} dataKey={key} stroke={color} dashArray={DASHES} curve={curveMonotoneX} />
    ));
}

export const layerItems = (layers?: readonly ChartLayer[]): LegendItem[] =>
  plotted(layers).map((layer) => ({
    key: layer.key,
    label: sourced(layer),
    color: layer.line ? layer.color : shade(layer.color),
    ...(layer.line ? { mark: "dashed" as const } : {}),
  }));

/** The layers' values at the hovered bucket, each that has one there. */
export function layerRows(
  layers: readonly ChartLayer[] | undefined,
  point: Readonly<Record<string, unknown>>,
  hidden: ReadonlySet<string>,
): TooltipRow[] {
  return plotted(layers)
    .filter(({ key }) => !hidden.has(key))
    .flatMap((layer) => {
      const { key, color, column, format, line } = layer;
      const written = (at: string): string | undefined => {
        const value = point[at];
        return typeof value === "number" ? formatNumber(value, column.format, format) : undefined;
      };
      const value = written(key);
      const low = written(`${key}${LOW}`);
      const high = written(`${key}${HIGH}`);
      const range = low === undefined || high === undefined ? undefined : `${low} – ${high}`;
      const label = sourced(layer);
      return [
        ...(value === undefined ? [] : [{ label, color, value }]),
        ...(range === undefined
          ? []
          : [{ label: line ? `${layer.label} range` : label, color: shade(color), value: range }]),
      ];
    });
}
