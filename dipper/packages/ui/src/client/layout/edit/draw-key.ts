// What an app and its cards draw with, apart from where the cards sit and what hand edits change
// (concept/apps.md#hand-edits). A drag, a resize, or a hand edit keeps these the same, so the page
// keeps its loaded data and its open Edit menu, and only redraws what changed. Any other change to
// a card draws that card afresh, and one to the app's datasets or inputs draws the whole page
// afresh, so its datasets run again.
import { placedComponents, type App, type Component } from "@dipper/core/browser";

/** Settings that need no page reset. The dataset cache tracks sparkline reads separately. */
const HAND_EDITED = new Set([
  "title",
  "text",
  "labels",
  "format",
  "formats",
  "reference_lines",
  "colors",
  "strokes",
  "cells",
  "dates",
  "better",
  "compare",
  "sparkline",
  "y_axis",
  "right_axis",
  "options",
]);

/** What one card draws with. Adding or removing a card leaves the others as they are. */
export function tileKey(component: Component): string {
  // Summaries, notes and headings need no fresh data and keep the editor mounted.
  return ["markdown", "section", "dynamic_summary"].includes(component.type)
    ? component.type
    : JSON.stringify(
        Object.entries(component).filter(([key]) => key !== "at" && !HAND_EDITED.has(key)),
      );
}

export function drawKey(app: App): string {
  const { layout: _layout, callouts: _callouts, document, ...rest } = app;
  // A document keeps its own blocks as it is typed in, so a new card in it opens it afresh.
  const cards = document === undefined ? [] : placedComponents(app);
  return JSON.stringify([rest, cards.map(({ component }) => tileKey(component)).toSorted()]);
}
