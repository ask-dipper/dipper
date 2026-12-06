// Where components sit on an app's grid (concept/apps.md#layout): 12 columns of 20px rows, each
// component a block at a column and a row, so many columns wide and so many rows tall. Placing a
// block pushes what it lands on down, and every block then floats up until it meets one above it,
// so there is never empty space above a block and a move never fails for lack of room. Pure, with
// no page to measure: the ops and the page's gestures share it.

export const COLUMNS = 12;

/** The height of one row, in pixels. */
export const ROW_PX = 20;

/** The gutter between components, in pixels. A component's card is this much shorter than its rows. */
export const GAP_PX = 16;

/** The tallest a component can be, in rows. */
export const MAX_HEIGHT = 160;

/** The page resizes heights two rows at a time, so components line up easily. */
const HEIGHT_STEP = 2;

/** A component's place: its column and row from 0, its width in columns and its height in rows. */
export interface Block {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

type Rect = Omit<Block, "id">;

const overlaps = (a: Rect, b: Rect): boolean =>
  sharesColumns(a, b) && a.y < b.y + b.h && b.y < a.y + a.h;

const sharesColumns = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && b.x < a.x + a.w;

/** Reading order: top to bottom, then left to right. */
const byPosition = (a: Block, b: Block): number => a.y - b.y || a.x - b.x;

const bottom = (rect: Rect): number => rect.y + rect.h;

/** A height rounded to the nearest step the page resizes by. */
export const snapHeight = (h: number): number => Math.round(h / HEIGHT_STEP) * HEIGHT_STEP;

/** A height moved by whole steps. The first step from an odd height lands on the even one beside it. */
export function stepHeight(h: number, steps: number): number {
  if (steps === 0) {
    return h;
  }
  const round = steps > 0 ? Math.floor : Math.ceil;
  return (round(h / HEIGHT_STEP) + steps) * HEIGHT_STEP;
}

/**
 * Each block raised until it meets a block above it in its columns, or the top. Blocks never move
 * sideways, so room left beside a block stays. Expects blocks that don't overlap.
 */
export function floatUp(blocks: readonly Block[]): Block[] {
  const placed: Block[] = [];
  for (const block of blocks.toSorted(byPosition)) {
    const above = placed.filter((other) => other.y < block.y && sharesColumns(other, block));
    const floor = Math.max(0, ...above.map(bottom));
    placed.push({ ...block, y: Math.min(block.y, floor) });
  }
  return placed.toSorted(byPosition);
}

/** The block moved below each settled block it lands on, until it lands on none. */
function settle(settled: readonly Block[], block: Block): Block {
  const hit = settled.find((other) => overlaps(other, block));
  return hit === undefined ? block : settle(settled, { ...block, y: bottom(hit) });
}

/**
 * The blocks with `moved` at its place: every block it lands on moves below it, and so on down
 * the page in reading order. Blocks only move down.
 */
export function pushDown(blocks: readonly Block[], moved: Block): Block[] {
  const settled: Block[] = [moved];
  for (const block of blocks.filter(({ id }) => id !== moved.id).toSorted(byPosition)) {
    settled.push(settle(settled, block));
  }
  return settled.toSorted(byPosition);
}

/** A move or a resize as it is kept: the others pushed down, then every block floated up. */
export function place(blocks: readonly Block[], moved: Block): Block[] {
  return floatUp(pushDown(blocks, moved));
}

/**
 * Where a placed block comes to rest. A drag shows this in place of the row under the pointer, so
 * the page holds still until the resting place changes.
 */
export function landing(blocks: readonly Block[], moved: Block): Block {
  return place(blocks, moved).find(({ id }) => id === moved.id) ?? moved;
}

/**
 * The row a block dropped at column `x`, row `y` aims at. Past the middle of a block in the way
 * it goes under that block, and before the middle it stays, to push that block down. The choice
 * turns only at the middle, so a drag across a tall block swaps with it once.
 */
export function dropRow(blocks: readonly Block[], moving: Block, x: number, y: number): number {
  const others = blocks.filter(({ id }) => id !== moving.id);
  const under = others.find(
    (other) => overlaps(other, { ...moving, x, y }) && y * 2 >= other.y * 2 + other.h,
  );
  return under === undefined ? y : dropRow(blocks, moving, x, bottom(under));
}

/** The columns a block this wide can start at: the one asked for when it fits there, else all. */
function startColumns(w: number, x: number | undefined): number[] {
  if (x !== undefined && x >= 0 && x + w <= COLUMNS) {
    return [x];
  }
  return Array.from({ length: COLUMNS - w + 1 }, (_, column) => column);
}

/**
 * The first free place for a new block of this size: in the row of the last block or below it,
 * rows from the top and columns from the left, so components added one after another fill a row
 * and then start the next. With `x`, only that column is tried.
 */
export function freeSpot(
  blocks: readonly Block[],
  size: Pick<Block, "w" | "h">,
  x?: number,
): Pick<Block, "x" | "y"> {
  const w = Math.min(size.w, COLUMNS);
  const columns = startColumns(w, x);
  const last = blocks.toSorted(byPosition).at(-1);
  // Below the lowest block every column is free, so the search ends there at the latest.
  const end = Math.max(0, ...blocks.map(bottom));
  for (let y = last?.y ?? 0; y < end; y += 1) {
    const free = columns.find(
      (column) => !blocks.some((other) => overlaps(other, { x: column, y, w, h: size.h })),
    );
    if (free !== undefined) {
      return { x: free, y };
    }
  }
  return { x: columns[0] ?? 0, y: end };
}

/**
 * What is wrong with where blocks were put by hand, worded for whoever wrote them: a block that
 * reaches past the last column, and each block that overlaps an earlier one.
 */
export function placementProblems(blocks: readonly Block[]): string[] {
  const problems: string[] = [];
  for (const [index, block] of blocks.entries()) {
    if (block.x + block.w > COLUMNS) {
      problems.push(
        `${block.id} reaches past the ${String(COLUMNS)}th column: x ${String(block.x)} + w ${String(block.w)} is more than ${String(COLUMNS)}.`,
      );
    }
    for (const other of blocks.slice(0, index).filter((earlier) => overlaps(earlier, block))) {
      problems.push(
        `${block.id} overlaps ${other.id}. The next free y below ${other.id} in these columns is ${String(bottom(other))}. Leave out x and y to have it placed.`,
      );
    }
  }
  return problems;
}
