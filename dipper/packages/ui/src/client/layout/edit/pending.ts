// A move or a resize, drawn before the server answers (concept/apps.md#layout). The layout a
// gesture leaves is worked out with core's placedBy, as the server's ops do, and drawn at once. The
// ops go to the server one at a time, in the order they were made, and once the last one settles
// the page draws the server's layout again: the same when the op worked, the old one when it failed.
import {
  blocksOf,
  placedBy,
  withBlocks,
  type AppOp,
  type Component,
  type Placing,
} from "@dipper/core/browser";
import { useMemo } from "react";
import { useOptimisticEdits, type Preview } from "../../data/optimistic-edits.ts";
import type { SendOp } from "../../data/app-edit.ts";

type Components = readonly Component[];

export interface Pending {
  /** Sends an op: a move or a resize drawn at once and in turn, any other op straight on. */
  readonly edit: SendOp;
  /** The layout to draw: the gestures' result while any is in flight, else the app's own. */
  readonly components: Components;
}

/** The components as a move or a resize leaves them, or undefined when it isn't there. */
function placed(components: Components, op: Placing): Components | undefined {
  const blocks = placedBy(blocksOf([...components]), op);
  return blocks === undefined ? undefined : withBlocks(components, blocks);
}

const placing = (op: AppOp): op is Placing => op.op === "layout.move" || op.op === "layout.resize";

/** Layouts are plain data, and a resize to the same size returns new objects that hold the same. */
const same = (a: Components, b: Components): boolean => JSON.stringify(a) === JSON.stringify(b);

const movement: Preview<Components> = (from, op) => {
  if (!placing(op)) {
    return "send directly";
  }
  const next = placed(from, op);
  return next === undefined || same(next, from) ? undefined : next;
};

export function usePending(layout: Components, edit: SendOp | undefined): Pending {
  const { shown, send } = useOptimisticEdits(layout, edit, movement);
  return useMemo(() => ({ components: shown, edit: send }), [shown, send]);
}
