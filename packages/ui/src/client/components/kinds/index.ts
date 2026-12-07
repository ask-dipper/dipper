// The page's side of each kind of component (concept/apps.md#components): a file here for each
// kind, as core has one in apps/kinds/. Everything else on the page asks here what a component is.
import {
  combo,
  driverTree,
  kpi,
  markdown,
  placeholder,
  scatter,
  sankey,
  series,
  table,
  type Component,
} from "@dipper/core/browser";
import { drawCombo } from "./combo.tsx";
import type { Drawing } from "./drawing.ts";
import { drawDriverTree } from "./driver-tree.tsx";
import { drawKpi } from "./kpi.tsx";
import { drawMarkdown, drawTable } from "./deferred.tsx";
import { drawPlaceholder } from "./placeholder.tsx";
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
  if (sankey.is(component)) {
    return drawSankey(component);
  }
  if (scatter.is(component)) {
    return drawScatter(component);
  }
  if (table.is(component)) {
    return drawTable(component);
  }
  if (driverTree.is(component)) {
    return drawDriverTree(component);
  }
  if (markdown.is(component)) {
    return drawMarkdown(component);
  }
  return drawSection(component);
}
