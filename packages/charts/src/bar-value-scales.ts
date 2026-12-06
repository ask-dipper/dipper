import { scaleLinear } from "@visx/scale";
import type { ReactNode } from "react";
import type { LineConfig } from "./chart-context.tsx";
import { extractReferenceAreaConfigs } from "./reference-area-config.ts";
import { stackOffsetsOf } from "./stack-offsets.ts";
import { buildYScalesForLines, wrapSingleYScale } from "./y-axis-scales.ts";
import { includeReferenceAreas } from "./y-domain-utils.ts";

type ScaleLinear = ReturnType<typeof scaleLinear<number>>;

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
