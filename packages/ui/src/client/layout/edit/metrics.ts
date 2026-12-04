// The grid as it is on screen (concept/apps.md#layout): where its corner is in the window and how
// far apart its columns are. Rows are always ROW_PX apart. A gesture measures it again at each
// step, since the page can scroll under the pointer.
import { COLUMNS, GAP_PX, ROW_PX, type Block } from "@dipper/core/browser";

/** A length in pixels, as CSS takes it. */
export const px = (size: number): string => `${String(size)}px`;

/** The value, kept from `low` to `high`. */
export const clamp = (value: number, low: number, high: number): number =>
  Math.min(high, Math.max(low, value));

/** A place in the window, in pixels. */
export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Metrics {
  /** The grid's top left corner in the window. */
  readonly corner: Point;
  /** From one column's left edge to the next: a column and a gutter. */
  readonly pitch: number;
}

/**
 * The grid's measurements, or undefined while its components stack in one column, where nothing
 * can be dragged or resized.
 */
export function measure(grid: HTMLElement): Metrics | undefined {
  const columns = getComputedStyle(grid).gridTemplateColumns.trim().split(/\s+/);
  if (columns.length !== COLUMNS) {
    return undefined;
  }
  const { left, top, width } = grid.getBoundingClientRect();
  return { corner: { x: left, y: top }, pitch: (width + GAP_PX) / COLUMNS };
}

/** Where a block's top left corner is in the window. */
export const cornerOf = ({ corner, pitch }: Metrics, block: Pick<Block, "x" | "y">): Point => ({
  x: corner.x + block.x * pitch,
  y: corner.y + block.y * ROW_PX,
});

/** How wide a card of this many columns is, in pixels. */
export const widthOf = ({ pitch }: Metrics, w: number): number => w * pitch - GAP_PX;

/** How tall a card of this many rows is, in pixels. */
export const heightOf = (h: number): number => h * ROW_PX - GAP_PX;
