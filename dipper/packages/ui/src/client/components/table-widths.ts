// A column's own width and wrapping (concept/apps.md#column-widths-and-wrapping): what the
// table's `cells` sets, what a hand resize lays over it, and the `cells` a change leaves.
import { COLUMN_WIDTH, type Column } from "@dipper/core/browser";
import { withField } from "../data/field-map.ts";
import { displayOf, type Cells, type Settled, type Display } from "./table-display.ts";

/** How far one press of an arrow key on a column's edge resizes it. */
export const WIDTH_STEP = 16;

/** The padding a cell keeps on each side of its value, which the column's width includes. */
const CELL_PADDING = 8;

/** A width kept between the narrowest and widest a column can be, in whole pixels. */
export const clampWidth = (width: number): number =>
  Math.round(Math.min(COLUMN_WIDTH.max, Math.max(COLUMN_WIDTH.min, width)));

/** The room a column's value has inside its cell's padding. */
export const valueRoom = (width: number): number => width - 2 * CELL_PADDING;

/** Whether the column's text wraps: unless it says not to. Numbers, dates, and pictures never do. */
export function wrapsOf(cells: Settled | undefined, column: Column): boolean {
  const display = displayOf(cells, column);
  return (
    display?.wrap !== false &&
    display?.show !== "image" &&
    column.type !== "number" &&
    column.type !== "time"
  );
}

/**
 * Text no longer than this never reaches 48 characters' width, even in wide letters, so a column
 * that holds nothing longer can't wrap without a width of its own.
 */
const NEVER_WRAPS = 24;

/**
 * Whether any row can be taller than one line, so the table measures each one: a column that wraps
 * and has its own width, or a value long enough to wrap at 48 characters.
 */
export function mayWrap(
  shown: readonly Column[],
  cells: Settled | undefined,
  sizes: {
    readonly widths: readonly (number | undefined)[];
    readonly widest: readonly (readonly string[])[];
  },
): boolean {
  return shown.some(
    (column, index) =>
      wrapsOf(cells, column) &&
      (sizes.widths[index] !== undefined || (sizes.widest[index]?.[0]?.length ?? 0) > NEVER_WRAPS),
  );
}

/**
 * Widths set by hand on this page, by field name, over the `cells` they were set against. Null
 * puts a column back to sizing itself. A new `cells`, as after a saved change or an undo, drops
 * them, so the table shows what the app now says.
 */
export interface Resized {
  readonly cells: Settled | undefined;
  readonly widths: Readonly<Record<string, number | null>>;
}

/** Each shown column's width, in order: its hand resize, else its own, else none. */
export function widthsOf(
  shown: readonly Column[],
  cells: Settled | undefined,
  resized: Resized,
): (number | undefined)[] {
  const widths = resized.cells === cells ? resized.widths : {};
  return shown.map((column) => {
    const set = Object.hasOwn(widths, column.name) ? widths[column.name] : undefined;
    return set === undefined ? displayOf(cells, column)?.width : (set ?? undefined);
  });
}

/**
 * `cells` with one part of one column's display set, or removed when `value` is undefined. A
 * display left empty is removed, and null when no column has one, which removes `cells`.
 */
export function withCellPart<K extends "width" | "wrap">(
  cells: Cells | undefined,
  field: string,
  part: K,
  value: Display[K] | undefined,
): Cells | null {
  const own = cells !== undefined && Object.hasOwn(cells, field) ? cells[field] : undefined;
  const { [part]: _old, ...rest } = own ?? {};
  const display: Cells[string] = value === undefined ? rest : { ...rest, [part]: value };
  return withField(cells, field, Object.keys(display).length === 0 ? undefined : display);
}
