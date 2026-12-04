// What a move or a resize does to an app's blocks, free of YAML so the page can use it too.

import { place, type Block } from "../placement.ts";
import type { AppOp } from "./schema.ts";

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
