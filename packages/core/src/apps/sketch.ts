// A sketch becomes the app once nothing on it is a placeholder (concept/apps.md#sketches).
import type { Document } from "yaml";
import { placeholder } from "./kinds/placeholder.ts";
import type { App } from "./schema.ts";
import { placedComponents } from "./tree.ts";

/** Whether the app is a sketch with every component promoted. */
function finished(app: App): boolean {
  return (
    app.sketch === true && !placedComponents(app).some(({ component }) => placeholder.is(component))
  );
}

/**
 * The app as it publishes: a sketch with no placeholder left loses `sketch` and its callouts, so
 * it becomes the app instead of being thrown away. Any other app publishes as it is.
 */
export function finishSketch(doc: Document, app: App): App {
  if (!finished(app)) {
    return app;
  }
  doc.delete("sketch");
  doc.delete("callouts");
  const { sketch: _sketch, callouts: _callouts, ...rest } = app;
  return rest;
}
