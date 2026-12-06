// What an app draws with, apart from where its components sit and what hand edits change
// (concept/apps.md#hand-edits). A drag, a resize, or a hand edit keeps this the same, so the page
// keeps its loaded data and its open Edit menu, and only redraws what changed. Any other change to
// the draft alters it, and the page draws afresh, so its datasets run again.
import { placedComponents, type App } from "@dipper/core/browser";

/** What a hand edit sets. None of it reaches a dataset's query. */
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
]);

export function drawKey(app: App): string {
  const { layout: _layout, callouts: _callouts, ...rest } = app;
  const components = placedComponents(app)
    .map(({ component }) => component)
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((component) =>
      Object.entries(component).filter(([key]) => key !== "at" && !HAND_EDITED.has(key)),
    );
  return JSON.stringify([rest, components]);
}
