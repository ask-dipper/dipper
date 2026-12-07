// The kinds of component an app can hold (concept/apps.md#components), put together from each
// kind's own file. Adding a kind is a file here and a line in each list below, and the compiler
// then names every other place that has to know about it.
import Type, { type Static } from "typebox";
import { combo } from "./combo.ts";
import { driverTree } from "./driver-tree.ts";
import { kpi } from "./kpi.ts";
import { listed } from "../../listed.ts";
import { markdown } from "./markdown.ts";
import { placeholder } from "./placeholder.ts";
import type { Bound, KindFacts } from "./parts.ts";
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
  sankey.schema,
  driverTree.schema,
  table.schema,
  markdown.schema,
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
  sankey.answer,
  table.answer,
]);
export type AnswerComponent = Static<typeof AnswerComponent>;

/** What each `type` of component says about itself, in the order an app's schema lists them. */
export const KINDS: Readonly<Record<Component["type"], KindFacts>> = {
  ...kpi.types,
  ...series.types,
  ...combo.types,
  ...scatter.types,
  ...sankey.types,
  ...driverTree.types,
  ...table.types,
  ...markdown.types,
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
  if (sankey.is(component)) {
    return sankey.bind(component);
  }
  return table.bind(component);
}

/** The types that draw a dataset's rows, as a sentence names them: "kpi, line, bar, scatter, or table". */
export const DATA_KINDS = listed(
  [kpi, series, combo, scatter, sankey, table].flatMap((kind) => Object.keys(kind.types)),
  "or",
);

/** When to pick each of them, as the agent's rules say it, with the ones most often right first. */
export const KIND_HINTS = [series, combo, scatter, sankey, table, kpi]
  .flatMap((kind) => Object.values(kind.types).map(({ hint }) => hint))
  .join(", ");
