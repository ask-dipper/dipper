// What an app draws with, apart from where its components sit and what hand edits change
// (concept/apps.md#hand-edits). A drag, a resize, or a hand edit keeps this the same, so the page
// keeps its loaded data and its open Edit menu, and only redraws what changed. Any other change to
// the draft alters it, and the page draws afresh, so its datasets run again.
import { placedComponents, type App } from "@dipper/core/browser";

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

export function drawKey(app: App): string {
  const { layout: _layout, callouts: _callouts, document: _document, ...rest } = app;
  const components = placedComponents(app)
    .map(({ component }) => component)
    // Summaries, notes and headings need no fresh data and keep the editor mounted.
    .filter(
      (component) =>
        component.type !== "markdown" &&
        component.type !== "section" &&
        component.type !== "dynamic_summary",
    )
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((component) =>
      Object.entries(component).filter(([key]) => key !== "at" && !HAND_EDITED.has(key)),
    );
  return JSON.stringify([rest, components]);
}
