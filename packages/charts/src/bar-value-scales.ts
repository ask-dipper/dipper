import { scaleLinear } from "@visx/scale";
import type { ReactNode } from "react";
import type { LineConfig } from "./chart-context.tsx";
import { includeReferenceLines } from "./reference-line.tsx";
import { stackOffsetsOf } from "./stack-offsets.ts";
import { buildYScales, type YDomain, type YScales } from "./y-axis-scales.ts";
import { computeYDomainsByAxis } from "./y-domain-utils.ts";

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

/** A stack fits the totals above and below zero. Grouped bars fit their individual values. */
function barDomains({ data, series, isHorizontal, stacked }: BarValueScaleOptions) {
  const stack = stacked ? computeStackExtent(data, series) : undefined;
  const resolveDomain = (keys: string[]): YDomain => {
    const { min, max } = stack ?? scanSeriesBounds(data, keys);
    // Grouped columns use exactly 110 here. Padding 100 by 10% puts the end just past
    // 110, which the scale rounds up to 120 for horizontal bars and stacks.
    if (!stacked && !isHorizontal && min === 0 && max === 0) {
      return [0, 110];
    }
    const upper = max === 0 && (stacked || min === 0) ? 100 : max;
    return [min * 1.1, upper * 1.1];
  };
  return isHorizontal
    ? { left: resolveDomain(series.map((line) => line.dataKey)) }
    : computeYDomainsByAxis({ lines: series, resolveDomain });
}

export function computeBarValueScales(options: BarValueScaleOptions): YScales {
  const { children, innerWidth, innerHeight, isHorizontal, fixed } = options;
  const domains = includeReferenceLines(barDomains(options), children);
  const range = isHorizontal ? [0, innerWidth] : [innerHeight, 0];
  return buildYScales(domains, (domain, axis) =>
    scaleLinear<number>({ range, domain: fixed[axis] ?? domain, nice: fixed[axis] === undefined }),
  );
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
