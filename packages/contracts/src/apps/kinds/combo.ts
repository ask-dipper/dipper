// A combo chart (concept/apps.md#components): measures as bars on a left axis and measures as
// lines on a right axis, over one x bucket, with no dimension splitting them into series.
import { strict } from "../../strict.ts";
import Type, { type Static, type TSchema } from "typebox";
import { Member } from "../../cube/schema.ts";
import {
  answerTitle,
  chartShown,
  colors,
  common,
  Field,
  fieldFormatProblems,
  format,
  formats,
  labels,
  Name,
  strokes,
  titled,
  unshownProblems,
  type Bound,
  type DataKindFacts,
  type Grouped,
} from "./parts.ts";

import { AxisEnds, axisEndsProblems } from "./y-axis.ts";

const TYPE = "combo";

/** What a combo chart draws, of an app's fields or of an answer's members. */
const drawn = <F extends TSchema>(field: F) => ({
  x: Type.Optional(field),
  bars: Type.Array(field, {
    minItems: 1,
    description: "Measures drawn as bars, on the left axis.",
  }),
  lines: Type.Array(field, {
    minItems: 1,
    description: "Measures drawn as lines, on the right axis.",
  }),
});

const schema = Type.Object(
  {
    ...common,
    type: Type.Literal(TYPE),
    dataset: Name,
    ...drawn(Field),
    events: Type.Optional(
      Type.Boolean({
        description:
          "Whether the chart marks events in range. On by default when x is a time dimension, and only then.",
      }),
    ),
    format,
    formats,
    labels,
    colors,
    strokes,
    y_axis: Type.Optional({
      ...AxisEnds,
      description: "Fixes the left (bars) axis' ends, such as { min: 0, max: 50000 }.",
    }),
    right_axis: Type.Optional({
      ...AxisEnds,
      description:
        "Fixes the right (lines) axis' ends, such as { min: 0, max: 1 } for a cumulative share or rate.",
    }),
  },
  strict,
);
export type ComboComponent = Static<typeof schema>;

const answer = Type.Object(
  { type: Type.Literal(TYPE), ...drawn(Member), title: answerTitle },
  {
    ...strict,
    description: "Bars and lines on two scales, from a dataset grouped by one dimension.",
  },
);

const types: Readonly<Record<ComboComponent["type"], DataKindFacts>> = {
  combo: {
    smallest: { w: 3, h: 12 },
    hint: "combo for measures on two scales, such as revenue as bars with a rate as a line",
  },
};

/** The fields named under `key` that aren't measures of the dataset. */
function nonMeasures(component: ComboComponent, key: "bars" | "lines", dataset: Grouped): string[] {
  const names = component[key].filter((name) => !dataset.measures.includes(name));
  return names.length === 0
    ? []
    : [
        `${component.id}'s ${key} must name measures in dataset ${component.dataset}: ${names.join(", ")}.`,
      ];
}

/** A combo chart displays one x bucket and no split; it never re-aggregates rows. */
function datasetProblems(component: ComboComponent, dataset: Grouped): string[] {
  const { id, x, bars, lines } = component;
  const both = bars.filter((name) => lines.includes(name));
  return [
    ...(dataset.grouping.length > 1
      ? [`${id} supports one grouping dimension, its x: a combo chart has no series split.`]
      : []),
    ...(x === undefined || dataset.grouping.includes(x)
      ? []
      : [`${id}'s x must name a grouping dimension in dataset ${component.dataset}.`]),
    ...nonMeasures(component, "bars", dataset),
    ...nonMeasures(component, "lines", dataset),
    ...(both.length === 0
      ? []
      : [`${id} draws ${both.join(", ")} as both a bar and a line. Name it in one of them.`]),
  ];
}

function bind(component: ComboComponent): Bound<Static<typeof answer>> {
  const { x, bars, lines } = component;
  const measures = [...bars, ...lines];
  const fields = [...(x === undefined ? [] : [x]), ...measures];
  return {
    fields,
    fieldProblems: [
      ...fieldFormatProblems(component, measures),
      ...unshownProblems(
        component.id,
        "sets a label for",
        Object.keys(component.labels ?? {}),
        measures,
      ),
      ...unshownProblems(
        component.id,
        "sets a color for",
        Object.keys(component.colors ?? {}),
        measures,
      ),
      ...Object.keys(component.strokes ?? {})
        .filter((name) => !lines.includes(name))
        .map(
          (name) =>
            `${component.id} sets a stroke for ${name}, which isn't one of its lines: ${lines.join(", ")}.`,
        ),
      ...axisEndsProblems(component.id, "y_axis", component.y_axis),
      ...axisEndsProblems(component.id, "right_axis", component.right_axis),
    ],
    datasetProblems: (dataset) => datasetProblems(component, dataset),
    derivedProblems: [],
    // A chart with no x shows its groups first.
    shown: chartShown(x, measures),
    answer: { type: TYPE, ...(x === undefined ? {} : { x }), bars, lines, ...titled(component) },
  };
}

export const combo = {
  schema,
  answer,
  types,
  is: (component: { readonly type: string }): component is ComboComponent =>
    component.type === TYPE && !("placeholder" in component),
  bind,
};
