// What a move, a resize or a new component does to an app's blocks, free of YAML so the page can
// use it too (preview.ts).

import {
  freeSpot,
  place,
  usualSizeOf,
  type AppOp,
  type Block,
  type Component,
  type Request,
} from "@dipper/contracts";

/** A move or a resize: the ops that change only a component's place. */
export type Placing = Extract<AppOp, { op: "layout.move" | "layout.resize" }>;

/**
 * Where a move or a resize leaves the blocks: the component takes its new place or size, what is
 * there moves below, and everything floats up. Undefined when the component isn't among them. The
 * page draws a gesture with this before the server answers, so the two agree.
 */
export function placedBy(blocks: readonly Block[], op: Placing): Block[] | undefined {
  const block = blocks.find((held) => held.id === op.id);
  if (block === undefined) {
    return undefined;
  }
  const changed =
    op.op === "layout.move"
      ? { ...block, x: op.x, y: op.y }
      : { ...block, w: op.w ?? block.w, h: op.h ?? block.h };
  return place(blocks, changed);
}

/**
 * The block a new component takes. With no place asked for it takes the first free one, and with
 * no size its kind's usual one.
 */
export function newBlock(
  blocks: readonly Block[],
  component: Component,
  request: Request = {},
): Block {
  const asked = { ...component.at, ...request };
  const size = { ...usualSizeOf(component), ...asked };
  const spot = asked.y === undefined ? freeSpot(blocks, size, asked.x) : { x: asked.x ?? 0 };
  return { id: component.id, w: size.w, h: size.h, y: asked.y ?? 0, ...spot };
}
