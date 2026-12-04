// The height that just shows a component's content (concept/apps.md#layout), for a double-click
// on its bottom handle. Only a component whose content scrolls has one: a table or a note
// (`data-fit` marks the part that scrolls). A chart or a KPI fills whatever height it is given.
import { GAP_PX, MAX_HEIGHT, ROW_PX, type Size } from "@dipper/core/browser";

/** A fitted component is never taller than this many rows: about a screen. */
const TALLEST_FIT = 40;

/** How tall, in pixels, what the scroller holds is. */
function contentHeight(scroller: Element): number | undefined {
  const first = scroller.firstElementChild;
  const last = scroller.lastElementChild;
  if (first === null || last === null) {
    return undefined;
  }
  return last.getBoundingClientRect().bottom - first.getBoundingClientRect().top;
}

/** A card height in pixels as rows, rounded up to the two-row step the page resizes by. */
export function rowsFor(pixels: number, min: Size): number {
  const rows = Math.ceil((pixels + GAP_PX) / ROW_PX / 2) * 2;
  return Math.min(Math.max(rows, min.h), TALLEST_FIT, MAX_HEIGHT);
}

/** The height in rows at which the tile just shows its content, or undefined when it has none to fit. */
export function fittedHeight(tile: HTMLElement, min: Size): number | undefined {
  const scroller = tile.querySelector("[data-fit]");
  const content = scroller === null ? undefined : contentHeight(scroller);
  if (scroller === null || content === undefined) {
    return undefined;
  }
  // Everything around the scroller, the title and the padding, keeps its height.
  const around = tile.getBoundingClientRect().height - scroller.getBoundingClientRect().height;
  return rowsFor(around + content, min);
}
