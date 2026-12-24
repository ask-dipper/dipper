// A chart's x: where each row sits across the plot, in one of three kinds. A time or a number x
// places a row by its value; a category x gives each row a band and places it in the band's
// middle. Every part of a chart asks the model where a row is (`at`) and which row is nearest a
// pixel (`nearestIndex`).
// A horizontal bar chart's categories run down the plot, so there `at` is a distance from the top.
import type { scaleLog } from "@visx/scale";
import { scaleBand, scaleLinear, scaleTime } from "@visx/scale";
import { BAR_GAP, bandCenteredTimeScale } from "./band-slots.ts";

type Row = Record<string, unknown>;
type ScaleTime = ReturnType<typeof scaleTime<number>>;
type ScaleLinear = ReturnType<typeof scaleLinear<number>>;
type ScaleLog = ReturnType<typeof scaleLog<number>>;
type ScaleBand = ReturnType<typeof scaleBand<string>>;

interface Placed {
  /** Where the row sits across the plot, in pixels from its left edge. */
  readonly at: (row: Row) => number;
}

export interface TimeX extends Placed {
  readonly kind: "time";
  readonly scale: ScaleTime;
  readonly value: (row: Row) => Date;
}

export interface NumberX extends Placed {
  readonly kind: "number";
  /** Linear, or on a scatter plot that asks for it, logarithmic. */
  readonly scale: ScaleLinear | ScaleLog;
  /** Whether the scale is logarithmic, which labels powers of ten. */
  readonly log: boolean;
  readonly value: (row: Row) => number;
}

export interface CategoryX extends Placed {
  readonly kind: "category";
  readonly scale: ScaleBand;
  /** The band the row is in. The chart supplies it, so it needn't be a field of the row. */
  readonly key: (row: Row) => string;
}

export type XModel = TimeX | NumberX | CategoryX;
export type XKind = XModel["kind"];

function timeX(scale: ScaleTime, value: (row: Row) => Date): TimeX {
  return { kind: "time", scale, value, at: (row) => scale(value(row)) };
}

export function numberX(
  scale: ScaleLinear | ScaleLog,
  value: (row: Row) => number,
  log = false,
): NumberX {
  return { kind: "number", scale, log, value, at: (row) => scale(value(row)) };
}

export function categoryX(scale: ScaleBand, key: (row: Row) => string): CategoryX {
  return {
    kind: "category",
    scale,
    key,
    at: (row) => (scale(key(row)) ?? 0) + scale.bandwidth() / 2,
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

/** A band for each of `keys`, across `width`, spaced as a bar chart's bands are. */
export function bands(keys: readonly string[], width: number, gap = BAR_GAP): ScaleBand {
  return scaleBand<string>({ domain: [...keys], range: [0, width], padding: gap });
}

/** A category x that gives each row its own band, by its place in order, whatever its label. */
export function rowBandX(rows: readonly Row[], width: number): CategoryX {
  const keys = new Map(rows.map((row, index) => [row, String(index)]));
  return categoryX(bands([...keys.values()], width), (row) => keys.get(row) ?? "");
}

/**
 * The index of the row nearest `px` across the plot, or -1 when there are no rows. The rows must
 * be in x order, as every chart keeps them.
 */
export function nearestIndex(x: XModel, rows: readonly Row[], px: number): number {
  let low = 0;
  let high = rows.length - 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    const row = rows[middle];
    if (row !== undefined && x.at(row) < px) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  const right = rows[low];
  const left = rows[low - 1];
  if (right === undefined) {
    return -1;
  }
  return left !== undefined && px - x.at(left) <= x.at(right) - px ? low - 1 : low;
}

/** A time x over rows one bucket each, each in the middle of its band (band-slots.ts). */
export function bucketTimeX(rows: readonly Row[], value: (row: Row) => Date, width: number): TimeX {
  const times = rows.map((row) => value(row).getTime());
  const scale =
    bandCenteredTimeScale(times, width) ??
    scaleTime<number>({
      domain: times.length === 0 ? [0, 1] : [Math.min(...times), Math.max(...times)],
      range: [0, width],
    });
  return timeX(scale, value);
}

/** A number x from the smallest value to the largest, edge to edge. */
export function spanNumberX(
  rows: readonly Row[],
  value: (row: Row) => number,
  range: readonly [number, number],
): NumberX {
  const values = rows.map(value);
  const low = Math.min(...values);
  const high = Math.max(...values);
  const domain = values.length === 0 ? [0, 1] : low === high ? [low - 1, high + 1] : [low, high];
  return numberX(scaleLinear<number>({ domain, range: [...range] }), value);
}

/** A row's value as a date: a Date as is, or a string or number Date reads. */
export function dateOf(value: unknown): Date {
  if (value instanceof Date) {
    return value;
  }
  return typeof value === "string" || typeof value === "number"
    ? new Date(value)
    : new Date(Number.NaN);
}

/** A row's value as a number, or NaN when it isn't one. */
export function numberOf(value: unknown): number {
  return typeof value === "number" ? value : Number.NaN;
}
