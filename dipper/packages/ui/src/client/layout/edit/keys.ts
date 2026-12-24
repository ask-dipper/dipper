// Moving and resizing from the keyboard (concept/apps.md#layout), worked out with no page to look
// at. Arrow keys on a component's grip move it, and on a resize handle change the size its edge
// sets. Shift takes a larger step.
import { COLUMNS, MAX_HEIGHT, stepHeight, type Block, type Size } from "@dipper/core/browser";
import type { Edges } from "./gestures.ts";
import { clamp } from "./metrics.ts";

/** Which way an arrow key points: across and down, each -1, 0 or 1. Undefined for other keys. */
function direction(key: string): { readonly dx: number; readonly dy: number } | undefined {
  const arrows: Readonly<Record<string, { dx: number; dy: number }>> = {
    ArrowLeft: { dx: -1, dy: 0 },
    ArrowRight: { dx: 1, dy: 0 },
    ArrowUp: { dx: 0, dy: -1 },
    ArrowDown: { dx: 0, dy: 1 },
  };
  return arrows[key];
}

/** The row just under the nearest block below this one in its columns, or its own row with none. */
function underNext(blocks: readonly Block[], block: Block): number {
  const below = blocks
    .filter(
      (other) =>
        other.id !== block.id &&
        other.y >= block.y + block.h &&
        other.x < block.x + block.w &&
        block.x < other.x + other.w,
    )
    .toSorted((a, b) => a.y - b.y)
    .at(0);
  return below === undefined ? block.y : below.y + below.h;
}

/**
 * Where an arrow key asks to move a block, as layout.move takes it: a column sideways (three with
 * `big`), up a row (five), which takes it past the block above, or down to under the next block
 * below. Undefined for another key.
 */
export function nudged(
  blocks: readonly Block[],
  block: Block,
  key: string,
  big: boolean,
): Block | undefined {
  const way = direction(key);
  if (way === undefined) {
    return undefined;
  }
  const x = clamp(block.x + way.dx * (big ? 3 : 1), 0, COLUMNS - block.w);
  const up = Math.max(0, block.y - (big ? 5 : 1));
  const y = [up, block.y, underNext(blocks, block)][way.dy + 1] ?? block.y;
  return { ...block, x, y };
}

/**
 * The size an arrow key leaves a block held by its right edge (left and right, a column) or its
 * bottom edge (up and down, a step of two rows), three at a time with `big`. Undefined for a key
 * that doesn't move that edge.
 */
export function sized(
  block: Block,
  press: { readonly edges: Edges; readonly key: string; readonly big: boolean },
  min: Size,
): Block | undefined {
  const way = direction(press.key);
  const steps = press.big ? 3 : 1;
  if (way === undefined) {
    return undefined;
  }
  if (press.edges === "right" && way.dx !== 0) {
    return { ...block, w: clamp(block.w + way.dx * steps, min.w, COLUMNS - block.x) };
  }
  if (press.edges === "bottom" && way.dy !== 0) {
    return { ...block, h: clamp(stepHeight(block.h, way.dy * steps), min.h, MAX_HEIGHT) };
  }
  return undefined;
}
