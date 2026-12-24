// Prefer the name the app supplies, then the visitor's catalog labels for the plotted measures.
// A dashboard can leave a title out and rely on result columns that Add hasn't queried.
import { kpi, listed, type App, type Component } from "@dipper/contracts";
import type { Meta } from "../cube/client.ts";
import { titleOf } from "../cube/wording.ts";

export function memberTitles(meta: Meta | undefined): Map<string, string> {
  const rows = meta?.cubes.flatMap((cube) => [...cube.measures, ...cube.dimensions]) ?? [];
  return new Map(rows.map((each) => [each.name, titleOf(each)]));
}

function fields(app: App, component: Component): string[] {
  if (kpi.is(component)) {
    return [component.field];
  }
  if ("y" in component) {
    const y = component.y;
    if (Array.isArray(y)) {
      return y.filter((item): item is string => typeof item === "string");
    }
    if (typeof y === "string") {
      return [y];
    }
  }
  return measures(app, component);
}
function measures(app: App, component: Component): string[] {
  if ("dataset" in component && typeof component.dataset === "string") {
    const source = app.datasets?.[component.dataset];
    if (source && "measures" in source) {
      return source.measures ?? [];
    }
  }
  return [];
}
export function widgetTitle(
  app: App,
  component: Component,
  titles: ReadonlyMap<string, string>,
): string {
  if (component.title !== undefined && component.title.trim() !== "") {
    return component.title;
  }
  const labels = fields(app, component).flatMap((field) => titles.get(field) ?? []);
  if (labels.length > 0) {
    return listed(labels);
  }
  const words = component.id.replaceAll(/[_-]+/gu, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : app.title;
}
