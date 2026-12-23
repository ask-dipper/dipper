// The page's side of each kind of component (concept/apps.md#components): a file here for each
// kind, as core has one in apps/kinds/. Everything else on the page asks here what a component is.
import {
  combo,
  custom,
  driverTree,
  dynamicSummary,
  kpi,
  markdown,
  placeholder,
  scatter,
  mapChart,
  sankey,
  series,
  table,
  type Component,
} from "@dipper/core/browser";
import { drawCombo } from "./combo.tsx";
import type { Drawing } from "./drawing.ts";
import { drawKpi } from "./kpi.tsx";
import { drawCustom, drawDriverTree, drawMarkdown, drawSummary, drawTable } from "./deferred.tsx";
import { drawPlaceholder } from "./placeholder.tsx";
import { drawMap } from "./map.tsx";
import { drawSankey } from "./sankey.tsx";
import { drawScatter } from "./scatter.tsx";
import { drawSection } from "./section.tsx";
import { drawSeries } from "./series.tsx";

/** How the page draws the component, by its kind. */
export function drawingOf(component: Component): Drawing {
  if (placeholder.is(component)) {
    return drawPlaceholder(component);
  }
  if (kpi.is(component)) {
    return drawKpi(component);
  }
  if (series.is(component)) {
    return drawSeries(component);
  }
  if (combo.is(component)) {
    return drawCombo(component);
  }
  if (mapChart.is(component)) {
    return drawMap(component);
  }
  if (sankey.is(component)) {
    return drawSankey(component);
  }
  if (scatter.is(component)) {
    return drawScatter(component);
  }
  if (table.is(component)) {
    return drawTable(component);
  }
  return drawOther(component);
}

function drawOther(
  component: Extract<
    Component,
    { type: "markdown" | "dynamic_summary" | "section" | "driver_tree" | "custom" }
  >,
): Drawing {
  if (driverTree.is(component)) {
    return drawDriverTree(component);
  }
  if (custom.is(component)) {
    return drawCustom(component);
  }
  if (markdown.is(component)) {
    return drawMarkdown(component);
  }
  return dynamicSummary.is(component) ? drawSummary(component) : drawSection(component);
}
