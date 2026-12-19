// What a table paints behind a cell's value: a bar from zero or a shade by the value, on a scale
// worked out from every row the table has (concept/apps.md#bars-and-heatmaps), and the color of a
// row or cell that meets a condition (concept/apps.md#highlights). Colors are the theme's, by
// name, so they follow light and dark mode.
import {
  highlightOf,
  type Column,
  type DatasetResult,
  type Highlight,
  type HighlightColor,
} from "@dipper/core/browser";
import { displayOf, type Cells, type Display } from "./table-display.ts";

type Row = DatasetResult["current"]["rows"][number];

/**
 * A theme color: the first series color, as a bar chart draws a measure, which says nothing of
 * good or bad, or the good or bad color.
 */
type PaintColor = "series" | "good" | "bad";

const COLOR: Readonly<Record<PaintColor, string>> = {
  series: "var(--chart-1)",
  good: "var(--theme-good)",
  bad: "var(--theme-bad)",
};

/** The CSS variable for a paint color. */
export const paintColor = (color: PaintColor): string => COLOR[color];

/** A color mixed into the cell at a percent of its strength, so the text stays readable on it. */
const mixed = (color: PaintColor, percent: number): string =>
  `color-mix(in oklab, ${COLOR[color]} ${String(percent)}%, transparent)`;

/** A bar's place in its cell, in percent of the cell's width. */
export interface Bar {
  readonly left: number;
  readonly width: number;
  /** Zero's position along the track, in percent of the cell's width. */
  readonly zero: number;
  readonly side: "positive" | "negative" | "zero";
  /** True when the column includes negative values and needs a zero reference hairline. */
  readonly zeroAxis: boolean;
  readonly color: PaintColor;
}

export interface Paint {
  /** The cell's background, as a CSS color. */
  readonly shade?: string | undefined;
  readonly bar?: Bar | undefined;
}

export type Painter = (row: Row, column: Column) => Paint;

/** The strongest shade, as a percent of the color, which keeps the number readable on top. */
const STRONGEST = 45;

const NOTHING: Paint = {};
const PLAIN: Painter = () => NOTHING;

interface Extent {
  readonly min: number;
  readonly max: number;
}

/** A color at a strength from 0 to 1. Nothing where it would be too faint to see. */
function shadeOf(color: PaintColor, strength: number): string | undefined {
  const percent = Math.round(Math.min(1, strength) * STRONGEST);
  return percent === 0 ? undefined : mixed(color, percent);
}

/** The smallest and largest number among the columns' cells. Undefined when they hold none. */
function extentOf(rows: readonly Row[], fields: readonly string[]): Extent | undefined {
  let min = Infinity;
  let max = -Infinity;
  for (const row of rows) {
    for (const field of fields) {
      const value = row[field];
      if (typeof value === "number") {
        min = Math.min(min, value);
        max = Math.max(max, value);
      }
    }
  }
  return min <= max ? { min, max } : undefined;
}

/** Each painted column's scale: its own values, or those of every column that shares its name. */
function extents(rows: readonly Row[], cells: Cells): Map<string, Extent> {
  const groups = new Map<string, string[]>();
  for (const [field, display] of Object.entries(cells)) {
    const key = display.scale ?? `.${field}`;
    groups.set(key, [...(groups.get(key) ?? []), field]);
  }
  const found = new Map<string, Extent>();
  for (const fields of groups.values()) {
    const extent = extentOf(rows, fields);
    if (extent !== undefined) {
      fields.forEach((field) => found.set(field, extent));
    }
  }
  return found;
}

/** The side of zero, or of a diverging center, that reads as bad for the column. */
const badSide = (column: Column): "above" | "below" =>
  column.better === "lower" ? "above" : "below";

/** A bar's color: the series color above zero, and below it the color of that side for the column. */
const barColor = (value: number, column: Column): PaintColor => {
  if (value >= 0) {
    return "series";
  }
  return badSide(column) === "below" ? "bad" : "good";
};

function barOf(value: number, display: Display, extent: Extent, column: Column): Bar | undefined {
  const low = Math.min(0, display.min ?? extent.min);
  const high = Math.max(0, display.max ?? extent.max);
  if (low === high) {
    return undefined;
  }
  const at = (n: number): number => (Math.min(high, Math.max(low, n)) - low) / (high - low);
  const zero = at(0);
  const end = at(value);
  return {
    left: Math.min(zero, end) * 100,
    width: Math.abs(end - zero) * 100,
    zero: zero * 100,
    side: value > 0 ? "positive" : value < 0 ? "negative" : "zero",
    zeroAxis: low < 0,
    color: barColor(value, column),
  };
}

function sequential(value: number, display: Display, extent: Extent): string | undefined {
  const low = display.min ?? extent.min;
  const high = display.max ?? extent.max;
  const strength = high > low ? (Math.max(low, value) - low) / (high - low) : 0.5;
  return shadeOf("series", strength);
}

function diverging(
  value: number,
  display: Display,
  extent: Extent,
  column: Column,
): string | undefined {
  const center = display.center ?? 0;
  const below = center - (display.min ?? extent.min);
  const above = (display.max ?? extent.max) - center;
  // One scale for both sides, unless an end is fixed, so equal distances shade equally.
  const widest = Math.max(below, above);
  const span = (fixed: number | undefined, own: number): number =>
    fixed === undefined ? widest : own;
  const side = value < center ? "below" : "above";
  const reach = side === "below" ? span(display.min, below) : span(display.max, above);
  const strength = reach > 0 ? Math.abs(value - center) / reach : 0;
  return shadeOf(side === badSide(column) ? "bad" : "good", strength);
}

function paintOf(value: number, display: Display, extent: Extent, column: Column): Paint {
  const shade =
    display.heat === "diverging"
      ? diverging(value, display, extent, column)
      : display.heat === "sequential"
        ? sequential(value, display, extent)
        : undefined;
  const bar = display.show === "bar" ? barOf(value, display, extent, column) : undefined;
  return { shade, bar };
}

/** What each cell paints for its value, from the table's `cells` and every row it has. */
function valuePainter(columns: readonly Column[], rows: readonly Row[], cells: Cells): Painter {
  const numbers = new Set(columns.filter((c) => c.type === "number").map((c) => c.name));
  const scales = extents(rows, cells);
  return (row, column) => {
    const display = displayOf(cells, column);
    const extent = scales.get(column.name);
    const value = row[column.name];
    if (display === undefined || extent === undefined || typeof value !== "number") {
      return NOTHING;
    }
    return numbers.has(column.name) ? paintOf(value, display, extent, column) : NOTHING;
  };
}

/** The pale shade the theme pairs with each color, which keeps text readable on it. */
const PALE: Readonly<Record<HighlightColor, string>> = {
  good: "var(--theme-good-bg)",
  bad: "var(--theme-bad-bg)",
  warning: "var(--theme-warning-bg)",
  neutral: "var(--theme-neutral-bg)",
  accent: "var(--theme-accent-tint)",
};

/** A cell's own highlight shows over its heat, and its heat over its row's highlight. */
function highlighted(paint: Painter, highlight: Highlight): Painter {
  // A row's cells ask one after another, so its rules are worked out once.
  const colors = new WeakMap<Row, ReturnType<typeof highlightOf>>();
  return (row, column) => {
    const found = colors.get(row) ?? highlightOf(highlight, row);
    colors.set(row, found);
    const own = paint(row, column);
    const color = found.cells[column.name] ?? (own.shade === undefined ? found.row : undefined);
    return color === undefined ? own : { ...own, shade: PALE[color] };
  };
}

/** What the table sets that paints its cells. */
export interface Painted {
  readonly cells?: Cells | undefined;
  readonly highlight?: Highlight | undefined;
}

/** What each cell paints, from what the table sets and every row it has. */
export function painter(
  columns: readonly Column[],
  rows: readonly Row[],
  { cells, highlight }: Painted,
): Painter {
  const values = cells === undefined ? PLAIN : valuePainter(columns, rows, cells);
  return highlight === undefined ? values : highlighted(values, highlight);
}
