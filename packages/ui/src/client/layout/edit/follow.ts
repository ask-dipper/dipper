// The held component follows the pointer (concept/apps.md#layout). The layout draws it at the
// place the gesture aims at, and this shifts it from there to the pointer, or for a resize sizes
// it to the pointer, with styles set straight on its tile, so a step that aims at the same place
// draws nothing else again.
import { COLUMNS, MAX_HEIGHT } from "@dipper/core/browser";
import type { Gesture } from "./gestures.ts";
import { clamp, cornerOf, heightOf, px, widthOf, type Metrics } from "./metrics.ts";

/** Puts the tile where the pointer holds it: shifted from its target for a move, sized for a resize. */
export function follow(tile: HTMLElement, gesture: Gesture, metrics: Metrics): void {
  const { pointer, grab, start, target } = gesture;
  if (!gesture.moving) {
    return;
  }
  if (gesture.kind === "move") {
    const corner = cornerOf(metrics, target);
    const dx = pointer.x - grab.x - corner.x;
    const dy = pointer.y - grab.y - corner.y;
    tile.style.transform = `translate(${px(dx)}, ${px(dy)})`;
    return;
  }
  const corner = cornerOf(metrics, start);
  const { edges, min } = gesture;
  if (edges !== "bottom") {
    const widest = widthOf(metrics, COLUMNS - start.x);
    tile.style.width = px(clamp(pointer.x - grab.x - corner.x, widthOf(metrics, min.w), widest));
  }
  if (edges !== "right") {
    const tallest = heightOf(MAX_HEIGHT);
    tile.style.height = px(clamp(pointer.y - grab.y - corner.y, heightOf(min.h), tallest));
  }
}

/** Lets the tile go back to where and how large the layout draws it. */
export function letGo(tile: HTMLElement): void {
  tile.style.removeProperty("transform");
  tile.style.removeProperty("width");
  tile.style.removeProperty("height");
}
