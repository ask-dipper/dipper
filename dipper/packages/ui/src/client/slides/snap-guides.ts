// Element-to-element and slide-margin snap calculations for the 1600x900 slide canvas.
import { SLIDE_HEIGHT, SLIDE_WIDTH, type SlideBox, type SlideElement } from "@dipper/core/browser";

export interface GuideLine {
  readonly axis: "x" | "y";
  readonly source: "page" | "element";
  readonly pos: number;
  readonly start: number;
  readonly end: number;
}

export interface SnapResult {
  readonly x: number;
  readonly y: number;
  readonly guides: readonly GuideLine[];
}

interface Target {
  readonly source: "page" | "element";
  readonly pos: number;
  readonly start: number;
  readonly end: number;
}

const SNAP_THRESHOLD = 10;

const SLIDE_X_TARGETS: readonly Target[] = [
  { source: "page", pos: 88, start: 0, end: SLIDE_HEIGHT },
  { source: "page", pos: SLIDE_WIDTH / 2, start: 0, end: SLIDE_HEIGHT },
  { source: "page", pos: SLIDE_WIDTH - 88, start: 0, end: SLIDE_HEIGHT },
];

const SLIDE_Y_TARGETS: readonly Target[] = [
  { source: "page", pos: 56, start: 0, end: SLIDE_WIDTH },
  { source: "page", pos: SLIDE_HEIGHT / 2, start: 0, end: SLIDE_WIDTH },
  { source: "page", pos: SLIDE_HEIGHT - 56, start: 0, end: SLIDE_WIDTH },
];

function targetsFromSiblings(others: readonly SlideElement[], axis: "x" | "y"): Target[] {
  const targets: Target[] = [];
  for (const item of others) {
    const { x, y, w, h } = item.at;
    if (axis === "x") {
      targets.push(
        { source: "element", pos: x, start: y, end: y + h },
        { source: "element", pos: x + w / 2, start: y, end: y + h },
        { source: "element", pos: x + w, start: y, end: y + h },
      );
    } else {
      targets.push(
        { source: "element", pos: y, start: x, end: x + w },
        { source: "element", pos: y + h / 2, start: x, end: x + w },
        { source: "element", pos: y + h, start: x, end: x + w },
      );
    }
  }
  targets.push(...(axis === "x" ? SLIDE_X_TARGETS : SLIDE_Y_TARGETS));
  return targets;
}

function bestAxisSnap(
  value: number,
  size: number,
  crossStart: number,
  crossEnd: number,
  targets: readonly Target[],
  axis: "x" | "y",
): { value: number; guide: GuideLine | undefined } {
  const anchors = [0, size / 2, size];
  let bestDist = SNAP_THRESHOLD + 1;
  let snapped = value;
  let guide: GuideLine | undefined;

  for (const target of targets) {
    for (const offset of anchors) {
      const dist = Math.abs(value + offset - target.pos);
      if (dist < bestDist) {
        bestDist = dist;
        snapped = target.pos - offset;
        guide = {
          axis,
          source: target.source,
          pos: target.pos,
          start: Math.min(crossStart, target.start),
          end: Math.max(crossEnd, target.end),
        };
      }
    }
  }
  return { value: snapped, guide };
}

/** Snaps a moving box to slide margins/centers and to all other elements' edges and centers. */
export function snapMoveBox(candidate: SlideBox, others: readonly SlideElement[]): SnapResult {
  const xSnap = bestAxisSnap(
    candidate.x,
    candidate.w,
    candidate.y,
    candidate.y + candidate.h,
    targetsFromSiblings(others, "x"),
    "x",
  );
  const ySnap = bestAxisSnap(
    candidate.y,
    candidate.h,
    xSnap.value,
    xSnap.value + candidate.w,
    targetsFromSiblings(others, "y"),
    "y",
  );
  const guides: GuideLine[] = [];
  if (xSnap.guide !== undefined) {
    guides.push(xSnap.guide);
  }
  if (ySnap.guide !== undefined) {
    guides.push(ySnap.guide);
  }
  return { x: xSnap.value, y: ySnap.value, guides };
}

function snapSingleEdge(
  edgePos: number,
  crossStart: number,
  crossEnd: number,
  targets: readonly Target[],
  axis: "x" | "y",
): { pos: number; guide: GuideLine | undefined } {
  let bestDist = SNAP_THRESHOLD + 1;
  let best = edgePos;
  let guide: GuideLine | undefined;
  for (const target of targets) {
    const dist = Math.abs(edgePos - target.pos);
    if (dist < bestDist) {
      bestDist = dist;
      best = target.pos;
      guide = {
        axis,
        source: target.source,
        pos: target.pos,
        start: Math.min(crossStart, target.start),
        end: Math.max(crossEnd, target.end),
      };
    }
  }
  return { pos: best, guide };
}

/** Snaps the actively resized edges of a box to slide margins and sibling elements. */
export function snapResizeBox(
  candidate: SlideBox,
  mode: string,
  others: readonly SlideElement[],
): { box: SlideBox; guides: readonly GuideLine[] } {
  let { x, y, w, h } = candidate;
  const guides: GuideLine[] = [];
  const xTargets = targetsFromSiblings(others, "x");
  const yTargets = targetsFromSiblings(others, "y");

  if (mode.includes("e")) {
    const s = snapSingleEdge(x + w, y, y + h, xTargets, "x");
    w = Math.max(24, s.pos - x);
    if (s.guide !== undefined) {
      guides.push(s.guide);
    }
  } else if (mode.includes("w")) {
    const right = x + w;
    const s = snapSingleEdge(x, y, y + h, xTargets, "x");
    x = Math.min(right - 24, s.pos);
    w = right - x;
    if (s.guide !== undefined) {
      guides.push(s.guide);
    }
  }
  if (mode.includes("s")) {
    const s = snapSingleEdge(y + h, x, x + w, yTargets, "y");
    h = Math.max(12, s.pos - y);
    if (s.guide !== undefined) {
      guides.push(s.guide);
    }
  } else if (mode.includes("n")) {
    const bottom = y + h;
    const s = snapSingleEdge(y, x, x + w, yTargets, "y");
    y = Math.min(bottom - 12, s.pos);
    h = bottom - y;
    if (s.guide !== undefined) {
      guides.push(s.guide);
    }
  }
  return { box: { ...candidate, x, y, w, h }, guides };
}
