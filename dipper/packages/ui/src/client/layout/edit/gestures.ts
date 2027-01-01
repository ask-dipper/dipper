// A drag or a resize as it goes (concept/apps.md#layout), worked out from where the pointer is
// with no page to look at. A press on a title bar or a grip holds a component, and it is picked
// up once the pointer has travelled a little, so a click stays a click. Each step aims the
// component at a place on the grid: a move at the cell under it, a resize at the nearest size.
import {
  COLUMNS,
  dropRow,
  GAP_PX,
  landing,
  MAX_HEIGHT,
  place,
  ROW_PX,
  snapHeight,
  type PlainOp,
  type Block,
  type Size,
} from "@dipper/core/browser";
import { clamp, cornerOf, type Metrics, type Point } from "./metrics.ts";

/** The part of a component a resize drags: its right edge, its bottom edge, or both by the corner. */
export type Edges = "right" | "bottom" | "corner";

/** The pointer travels this many pixels before a pressed component is picked up. */
const THRESHOLD_PX = 5;

interface Held {
  /** The component's block when the gesture began. */
  readonly start: Block;
  /**
   * What the gesture asks for now, as its op will: for a move the cell under the component, which
   * may be on top of another or leave room above.
   */
  readonly aim: Block;
  /** Where that leaves it, once what it lands on has moved down and everything has floated up. */
  readonly target: Block;
  /**
   * Whether the gesture shows on the page yet: a move once the pointer has travelled and the
   * component is picked up, a resize once the pointer moves at all, so a double-click on a handle
   * stays a double-click.
   */
  readonly moving: boolean;
  readonly pointer: Point;
  /**
   * From the corner the gesture drags to the pointer, when it was pressed: the component's top
   * left corner for a move, its bottom right corner for a resize.
   */
  readonly grab: Point;
}

export interface MoveGesture extends Held {
  readonly kind: "move";
  /** Where the press was. */
  readonly origin: Point;
}

export interface ResizeGesture extends Held {
  readonly kind: "resize";
  readonly edges: Edges;
  /** The smallest the component can be drawn. */
  readonly min: Size;
}

export type Gesture = MoveGesture | ResizeGesture;

/** What a pointer or keyboard gesture asks for and where it lands. */
export type Placement = Pick<Gesture, "kind" | "start" | "aim" | "target">;

/** A press on a component's title bar or grip, which becomes a move once the pointer travels. */
export function pressed(start: Block, pointer: Point, corner: Point): MoveGesture {
  const grab = { x: pointer.x - corner.x, y: pointer.y - corner.y };
  const held = { start, aim: start, target: start, pointer, grab };
  return { kind: "move", ...held, origin: pointer, moving: false };
}

/** A press on one of a component's resize handles. `corner` is the card's bottom right corner. */
export function gripped(
  start: Block,
  edges: Edges,
  min: Size,
  { pointer, corner }: { readonly pointer: Point; readonly corner: Point },
): ResizeGesture {
  const grab = { x: pointer.x - corner.x, y: pointer.y - corner.y };
  return {
    kind: "resize",
    start,
    aim: start,
    target: start,
    pointer,
    grab,
    edges,
    min,
    moving: false,
  };
}

/** Whether two blocks sit at the same place with the same size. */
export const samePlace = (a: Block, b: Block): boolean =>
  a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

/**
 * Send the requested move only when its landing changes. A resize sends just the dimensions
 * that changed, so it preserves another editor's work on the other edge of the card.
 */
export function gestureOp({ kind, start, aim, target }: Placement): PlainOp | undefined {
  if (samePlace(start, target)) {
    return undefined;
  }
  const { id } = start;
  if (kind === "move") {
    return { op: "layout.move", id, x: aim.x, y: aim.y };
  }
  const w = target.w === start.w ? {} : { w: target.w };
  const h = target.h === start.h ? {} : { h: target.h };
  return { op: "layout.resize", id, ...w, ...h };
}

function moved(
  gesture: MoveGesture,
  blocks: readonly Block[],
  metrics: Metrics,
  pointer: Point,
): MoveGesture {
  const { start, origin, grab } = gesture;
  const moving =
    gesture.moving || Math.hypot(pointer.x - origin.x, pointer.y - origin.y) > THRESHOLD_PX;
  if (!moving) {
    return { ...gesture, pointer };
  }
  const left = pointer.x - grab.x - metrics.corner.x;
  const top = pointer.y - grab.y - metrics.corner.y;
  const x = clamp(Math.round(left / metrics.pitch), 0, COLUMNS - start.w);
  const y = dropRow(blocks, start, x, Math.max(0, Math.round(top / ROW_PX)));
  const aim = { ...start, x, y };
  // The page shows where the drop comes to rest, so it holds still until that place changes.
  return { ...gesture, pointer, moving, aim, target: landing(blocks, aim) };
}

function resized(gesture: ResizeGesture, metrics: Metrics, pointer: Point): ResizeGesture {
  const { start, edges, grab, min } = gesture;
  const corner = cornerOf(metrics, start);
  const width = pointer.x - grab.x - corner.x;
  const height = pointer.y - grab.y - corner.y;
  const w = clamp(Math.round((width + GAP_PX) / metrics.pitch), min.w, COLUMNS - start.x);
  const h = clamp(snapHeight((height + GAP_PX) / ROW_PX), min.h, MAX_HEIGHT);
  const target = {
    ...start,
    w: edges === "bottom" ? start.w : w,
    h: edges === "right" ? start.h : h,
  };
  return { ...gesture, pointer, moving: true, aim: target, target };
}

/** The gesture with the pointer at a new place, among `blocks` on a grid measured as `metrics`. */
export function stepped(
  gesture: Gesture,
  blocks: readonly Block[],
  metrics: Metrics,
  pointer: Point,
): Gesture {
  return gesture.kind === "move"
    ? moved(gesture, blocks, metrics, pointer)
    : resized(gesture, metrics, pointer);
}

/** The layout to draw while the gesture holds its component: what its op would leave. */
export function previewed(blocks: readonly Block[], gesture: Gesture): Block[] {
  return place(blocks, gesture.aim);
}
