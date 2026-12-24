import type { Series } from "./pieces.tsx";

export type ChartRow = Readonly<Record<string, string | number | boolean | null>>;

export interface ChartProps {
  readonly rows: readonly ChartRow[];
  /** The key of the row's name or date. */
  readonly x: string;
  readonly series: readonly Series[];
  readonly width: number;
  readonly height: number;
  /** Writes an x value on the axis and in the tooltip. */
  readonly formatX?: (value: ChartRow[string]) => string;
  readonly formatY?: (value: number) => string;
  /** Writes a value on the axis. Left out, it is formatY's text with thousands shortened. */
  readonly formatTick?: (value: number) => string;
}

export const numberIn = (row: ChartRow, key: string): number | undefined => {
  const value = row[key];
  return typeof value === "number" ? value : undefined;
};

/** The row's name as the axis and the tooltip write it. */
export function nameOf(row: ChartRow, { x, formatX }: Pick<ChartProps, "x" | "formatX">): string {
  const value = row[x] ?? null;
  if (formatX !== undefined) {
    return formatX(value);
  }
  return value === null ? "–" : String(value);
}
