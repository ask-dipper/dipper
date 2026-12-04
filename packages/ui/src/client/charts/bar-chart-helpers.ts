import { scaleLinear } from "@visx/scale";
import type { ReactElement, ReactNode } from "react";
import { forEachChartChild } from "./chart-child-passthrough.ts";
import type { LineConfig, TooltipData } from "./chart-context.tsx";
import { dateBucketFormatter, shortDateFmt } from "./chart-formatters.ts";
import { extractReferenceAreaConfigs } from "./reference-area-config.ts";
import { stackOffsetsOf } from "./stack-offsets.ts";
import { buildYScalesForLines, normalizeYAxisId, wrapSingleYScale } from "./y-axis-scales.ts";
import { includeReferenceAreas } from "./y-domain-utils.ts";
import type { CategoryX } from "./x-model.ts";

type ScaleLinear = ReturnType<typeof scaleLinear<number>>;

const dateLabelFormats = [
  shortDateFmt,
  new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric" }),
  new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }),
  new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }),
] as const;

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

function readAxisId(value: unknown): string | number | undefined {
  return typeof value === "string" || typeof value === "number" ? value : undefined;
}

function readBarConfig(child: ReactElement): LineConfig | null {
  if (typeof child.props !== "object" || child.props === null) {
    return null;
  }
  const props: Record<string, unknown> = Object.fromEntries(Object.entries(child.props));
  const dataKey = nonEmptyString(props["dataKey"]);
  if (dataKey === undefined) {
    return null;
  }
  const stroke = nonEmptyString(props["stroke"]) ?? nonEmptyString(props["fill"]);
  return {
    dataKey,
    stroke: stroke ?? "var(--chart-line-primary)",
    strokeWidth: 0,
    yAxisId: readAxisId(props["yAxisId"]),
  };
}

export function extractBarConfigs(children: ReactNode): LineConfig[] {
  const configs: LineConfig[] = [];
  forEachChartChild(children, (child) => {
    const config = readBarConfig(child);
    if (config !== null) {
      configs.push(config);
    }
  });
  return configs;
}

export function resolveDateFormat(
  data: readonly Record<string, unknown>[],
  xDataKey: string,
): { readonly format: (date: Date) => string } {
  const dates = data
    .map((d) => d[xDataKey])
    .filter((value): value is Date => value instanceof Date);
  const bucketFormat = dateBucketFormatter(dates);
  if (bucketFormat !== null) {
    return { format: bucketFormat };
  }
  return (
    dateLabelFormats.find(
      (format) => new Set(dates.map((date) => format.format(date))).size === dates.length,
    ) ?? dateLabelFormats[3]
  );
}

function computeStackExtent(
  data: readonly Record<string, unknown>[],
  series: readonly LineConfig[],
): { readonly min: number; readonly max: number } {
  let min = 0;
  let max = 0;
  for (const d of data) {
    let up = 0;
    let down = 0;
    for (const line of series) {
      const value = d[line.dataKey];
      if (typeof value === "number") {
        if (value < 0) {
          down += value;
        } else {
          up += value;
        }
      }
    }
    min = Math.min(min, down);
    max = Math.max(max, up);
  }
  return { min, max };
}

function scanSeriesBounds(
  data: readonly Record<string, unknown>[],
  keys: readonly string[],
): { readonly min: number; readonly max: number } {
  let min = 0;
  let max = 0;
  for (const row of data) {
    for (const key of keys) {
      const value = row[key];
      if (typeof value === "number") {
        min = Math.min(min, value);
        max = Math.max(max, value);
      }
    }
  }
  return { min, max };
}

function domainPair(values: readonly number[]): [number, number] {
  return [values[0] ?? 0, values[1] ?? 100];
}

function nonZeroOrDefault(value: number, fallback: number): number {
  return value !== 0 ? value : fallback;
}

interface BarValueScaleOptions {
  readonly data: readonly Record<string, unknown>[];
  readonly series: readonly LineConfig[];
  readonly children: ReactNode;
  readonly innerWidth: number;
  readonly innerHeight: number;
  readonly isHorizontal: boolean;
  readonly stacked: boolean;
  readonly fixed: Readonly<Record<string, [number, number]>>;
}

function buildVerticalBarYScales(
  options: BarValueScaleOptions,
  stackExtent: { readonly min: number; readonly max: number },
  maxVal: number,
): Record<string, ScaleLinear> {
  const { data, series, children, innerHeight, stacked, fixed } = options;
  const scales = buildYScalesForLines({
    lines: series,
    data,
    innerHeight,
    resolveDomain: (dataKeys) => {
      if (stacked) {
        return [stackExtent.min * 1.1, maxVal * 1.1];
      }
      const { min, max } = scanSeriesBounds(data, dataKeys);
      return max === 0 && min === 0 ? [0, 110] : [min * 1.1, max * 1.1];
    },
  });
  const domains = includeReferenceAreas(
    Object.fromEntries(
      Object.entries(scales).map(([axis, scale]) => [axis, domainPair(scale.domain())]),
    ),
    extractReferenceAreaConfigs(children),
  );
  return Object.fromEntries(
    Object.entries(scales).map(([axis, scale]) => {
      const fixedDomain = fixed[axis];
      const next =
        fixedDomain !== undefined
          ? scale.copy().domain(fixedDomain)
          : scale
              .copy()
              .domain(domains[axis] ?? scale.domain())
              .nice();
      return [axis, next];
    }),
  );
}

export function computeBarValueScales(options: BarValueScaleOptions): {
  readonly valueScale: ScaleLinear;
  readonly yScales: Record<string, ScaleLinear>;
} {
  const { data, series, children, innerWidth, innerHeight, isHorizontal, stacked, fixed } = options;
  const stackExtent = computeStackExtent(data, series);
  const groupedBounds = scanSeriesBounds(
    data,
    series.map((line) => line.dataKey),
  );
  const maxVal = nonZeroOrDefault(stacked ? stackExtent.max : groupedBounds.max, 100);
  const minVal = stacked ? (isHorizontal ? stackExtent.min : 0) : groupedBounds.min;
  const hMax = minVal < 0 && !stacked ? groupedBounds.max : maxVal;

  const leftDomain = includeReferenceAreas(
    { left: [minVal * 1.1, hMax * 1.1] },
    extractReferenceAreaConfigs(children),
  )["left"];
  const fixedLeft = fixed["left"];
  const resolvedLeft = fixedLeft ?? leftDomain;
  const valueScale = scaleLinear({
    range: isHorizontal ? [0, innerWidth] : [innerHeight, 0],
    ...(resolvedLeft === undefined ? {} : { domain: resolvedLeft }),
    nice: fixedLeft === undefined,
  });

  if (isHorizontal) {
    return { valueScale, yScales: wrapSingleYScale(valueScale) };
  }
  return { valueScale, yScales: buildVerticalBarYScales(options, stackExtent, maxVal) };
}

export function buildStackOffsets(
  data: readonly Record<string, unknown>[],
  lines: readonly LineConfig[],
  stacked: boolean,
): Map<number, Map<string, number>> | undefined {
  if (!stacked) {
    return undefined;
  }
  const offsets = new Map<number, Map<string, number>>();
  const dataKeys = lines.map((line) => line.dataKey);
  data.forEach((d, i) => {
    offsets.set(i, stackOffsetsOf(d, dataKeys));
  });
  return offsets;
}

interface BarTooltipOptions {
  readonly pos: number;
  readonly columnWidth: number;
  readonly data: readonly Record<string, unknown>[];
  readonly lines: readonly LineConfig[];
  readonly x: CategoryX;
  readonly isHorizontal: boolean;
  readonly stacked: boolean;
  readonly stackOffsets: Map<number, Map<string, number>> | undefined;
  readonly yScales: Record<string, ScaleLinear>;
  readonly fallbackScale: ScaleLinear;
}

function computeBarTooltipPositions(
  d: Record<string, unknown>,
  clampedIndex: number,
  barPos: number,
  options: BarTooltipOptions,
): { readonly xPositions: Record<string, number>; readonly yPositions: Record<string, number> } {
  const { lines, x, isHorizontal, stacked, stackOffsets, yScales, fallbackScale } = options;
  const bandWidth = x.scale.bandwidth();
  const yPositions: Record<string, number> = {};
  const xPositions: Record<string, number> = {};
  const seriesCount = lines.length;
  const groupGap = seriesCount > 1 ? 4 : 0;
  const itemSize =
    seriesCount > 0 ? (bandWidth - groupGap * (seriesCount - 1)) / seriesCount : bandWidth;
  const offsets = stackOffsets?.get(clampedIndex);

  lines.forEach((line, idx) => {
    const value = d[line.dataKey];
    if (typeof value !== "number") {
      return;
    }
    const axisScale = yScales[normalizeYAxisId(line.yAxisId)] ?? fallbackScale;
    const scaled = axisScale(stacked ? (offsets?.get(line.dataKey) ?? 0) + value : value);
    const slotCenter = barPos + idx * (itemSize + groupGap) + itemSize / 2;
    if (isHorizontal) {
      xPositions[line.dataKey] = scaled;
      yPositions[line.dataKey] = stacked ? barPos + bandWidth / 2 : slotCenter;
    } else {
      yPositions[line.dataKey] = scaled;
      if (!stacked) {
        xPositions[line.dataKey] = slotCenter;
      }
    }
  });
  return { xPositions, yPositions };
}

export function computeBarTooltip(options: BarTooltipOptions): TooltipData | null {
  const { pos, columnWidth, data, x, isHorizontal } = options;
  const clampedIndex = Math.max(0, Math.min(data.length - 1, Math.floor(pos / columnWidth)));
  const d = data[clampedIndex];
  if (d === undefined) {
    return null;
  }
  const barPos = x.scale(x.key(d)) ?? 0;
  const { xPositions, yPositions } = computeBarTooltipPositions(d, clampedIndex, barPos, options);
  const tooltipX = isHorizontal ? Math.max(...Object.values(xPositions), 0) : x.at(d);
  return {
    point: d,
    index: clampedIndex,
    x: tooltipX,
    yPositions,
    xPositions: Object.keys(xPositions).length > 0 ? xPositions : undefined,
  };
}

/**
 * A React key for each band, from its label. Two rows can share a label, so a repeat gets its
 * count after it, and a chart without repeats keeps its labels as keys.
 */
export function distinctKeys(labels: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return labels.map((label) => {
    const count = seen.get(label) ?? 0;
    seen.set(label, count + 1);
    return count === 0 ? label : `${label}#${String(count)}`;
  });
}
