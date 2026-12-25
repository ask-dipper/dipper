// The kinds of component an app can hold (concept/apps.md#components), put together from each
// kind's own file. Adding a kind is a file here and a line in each list below, and the compiler
// then names every other place that has to know about it.
import Type, { type Static } from "typebox";
import type { Formats } from "../format.ts";
import { combo } from "./combo.ts";
import { custom } from "./custom.ts";
import { driverTree } from "./driver-tree.ts";
import { dynamicSummary } from "./dynamic-summary.ts";
import { kpi } from "./kpi.ts";
import { markdown } from "./markdown.ts";
import { placeholder } from "./placeholder.ts";
import type { Bound, KindFacts } from "./parts.ts";
import { mapChart } from "./map.ts";
import { sankey } from "./sankey.ts";
import { scatter } from "./scatter.ts";
import { section } from "./section.ts";
import { series } from "./series.ts";
import { table } from "./table.ts";

export const Component = Type.Union([
  kpi.schema,
  series.schema,
  combo.schema,
  scatter.schema,
  mapChart.schema,
  sankey.schema,
  driverTree.schema,
  table.schema,
  markdown.schema,
  dynamicSummary.schema,
  custom.schema,
  section.schema,
  placeholder.schema,
]);
export type Component = Static<typeof Component>;

/** A component that draws a dataset's rows, as every kind with a `dataset` does. */
export type DataComponent = Extract<Component, { dataset: string }>;

/** A component as an app has it, without the id and dataset Dipper fills in. */
export const AnswerComponent = Type.Union([
  kpi.answer,
  series.answer,
  combo.answer,
  scatter.answer,
  mapChart.answer,
  sankey.answer,
  table.answer,
  custom.answer,
]);
export type AnswerComponent = Static<typeof AnswerComponent>;

/** What each `type` of component says about itself, in the order an app's schema lists them. */
export const KINDS: Readonly<Record<Component["type"], KindFacts>> = {
  ...kpi.types,
  ...series.types,
  ...combo.types,
  ...scatter.types,
  ...mapChart.types,
  ...sankey.types,
  ...driverTree.types,
  ...table.types,
  ...markdown.types,
  ...dynamicSummary.types,
  ...custom.types,
  ...section.types,
};

/** How the component reads its dataset, by its kind. */
export function boundOf(component: DataComponent): Bound<AnswerComponent> {
  if (kpi.is(component)) {
    return kpi.bind(component);
  }
  if (series.is(component)) {
    return series.bind(component);
  }
  if (combo.is(component)) {
    return combo.bind(component);
  }
  if (scatter.is(component)) {
    return scatter.bind(component);
  }
  if (mapChart.is(component)) {
    return mapChart.bind(component);
  }
  if (sankey.is(component)) {
    return sankey.bind(component);
  }
  return table.bind(component);
}

/**
 * The formats a component writes its numbers with. A chart over x sets its format for the values
 * it draws, so a numeric x, such as days since a first order, keeps its own.
 */
export function formatsOf(component: DataComponent): Formats {
  if (!(series.is(component) || combo.is(component)) || component.x === undefined) {
    return component;
  }
  return { format: component.format, formats: component.formats, plain: [component.x] };
}

/** When to pick each of them, as the agent's rules say it, with the ones most often right first. */
export const KIND_HINTS = [series, combo, scatter, mapChart, sankey, table, kpi]
  .flatMap((kind) => Object.values(kind.types).map(({ hint }) => hint))
  .join(", ");
