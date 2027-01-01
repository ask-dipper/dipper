// Options an older Dipper took in an app file and no longer does. The file keeps them, so a chart
// saved with one still draws.
import { isRecord } from "../json.ts";

/** The chart types that could mark events on their dates. */
const MARKED_EVENTS = new Set(["line", "bar", "stacked_bar", "area", "stacked_area", "combo"]);

function current(component: unknown): unknown {
  if (!isRecord(component) || !MARKED_EVENTS.has(String(component["type"]))) {
    return component;
  }
  const { events, ...kept } = component;
  return typeof events === "boolean" ? kept : component;
}

/** The app file's value without the old options. */
export function withoutOldOptions(value: unknown): unknown {
  if (!isRecord(value)) {
    return value;
  }
  const { layout } = value;
  if (Array.isArray(layout)) {
    return { ...value, layout: layout.map(current) };
  }
  return isRecord(layout) && "fill" in layout
    ? { ...value, layout: { ...layout, fill: current(layout["fill"]) } }
    : value;
}
