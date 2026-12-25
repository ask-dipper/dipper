// A series chart (concept/apps.md#components): measures on y over one x bucket, with at most one
// dimension splitting them into series. Each type is the same component drawn another way, so a
// new way to draw one is a literal and a line in TYPES here, and an entry in the page's own list.
import { strict } from "../../strict.ts";
import Type, { type Static, type TSchema } from "typebox";
import { Member } from "../../cube/schema.ts";
import {
  answerTitle,
  chartShown,
  colors,
  common,
  Field,
  fieldNamingProblems,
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
import { layerProblems, Layers } from "./layers.ts";
import { referenceLineProblems, ReferenceLines } from "./reference-lines.ts";
import { AxisEnds, YAxis, yAxisProblems } from "./y-axis.ts";

const type = Type.Union([
  Type.Literal("line"),
  Type.Literal("bar"),
  Type.Literal("stacked_bar"),
  Type.Literal("area"),
  Type.Literal("stacked_area"),
]);
export type SeriesType = Static<typeof type>;

/** A chart needs room for its axes. */
const SMALLEST = { w: 3, h: 12 };

const TYPES: Readonly<Record<SeriesType, DataKindFacts>> = {
  line: { smallest: SMALLEST, hint: "line for a measure over time" },
  bar: { smallest: SMALLEST, hint: "bar to compare categories" },
  stacked_bar: {
    smallest: SMALLEST,
    hint: "stacked_bar for parts of a total by category or over time (set percent: true for a 100% stacked bar)",
  },
  area: { smallest: SMALLEST, hint: "area for a measure over time where the volume matters" },
  stacked_area: {
    smallest: SMALLEST,
    hint: "stacked_area for parts of a total over time with many buckets (set percent: true for a 100% stacked area)",
  },
};

const isSeriesType = (name: string): name is SeriesType => Object.hasOwn(TYPES, name);

/** Bars drawn sideways (concept/apps.md#components), in an app and in an answer alike. */
const horizontal = Type.Optional(
  Type.Boolean({
    description:
      "On a bar or stacked_bar, draws the categories down the left side in the dataset's row order, with bars running right: for a ranking, or names too long to sit under bars. Not for a line, or for x over time.",
  }),
);

/** 100% stacked bars or areas (concept/apps.md#components), in an app and in an answer alike. */
const percent = Type.Optional(
  Type.Boolean({
    description:
      "On a stacked_bar or stacked_area, normalizes each bucket to 100% (0%–100% value axis) so segments show shares of the bucket total. Not for line, bar, or area, and cannot be combined with y_axis or reference_lines.",
  }),
);

/** What a series chart draws, of an app's fields or of an answer's members. */
const drawn = <F extends TSchema>(field: F) => ({
  x: Type.Optional(field),
  y: Type.Array(field, { minItems: 1 }),
  right: Type.Optional(
    Type.Array(field, {
      minItems: 1,
      description:
        "On a line chart, the measures of y drawn against a second axis on the right, for lines on different scales, such as revenue with a return rate. The rest of y keeps the left axis (fix its bounds with y_axis and the right's with right_axis). Not for a bar or an area: a combo chart draws bars with lines.",
    }),
  ),
});

const schema = Type.Object(
  {
    ...common,
    type,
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
    horizontal,
    percent,
    reference_lines: Type.Optional(ReferenceLines),
    layers: Type.Optional(Layers),
    y_axis: Type.Optional(YAxis),
    right_axis: Type.Optional({
      ...AxisEnds,
      description:
        "Fixes the right axis' ends on a line chart with right, such as { min: 0, max: 1 } for a rate or cumulative share.",
    }),
  },
  strict,
);
export type SeriesComponent = Static<typeof schema>;

const answer = Type.Object(
  { type, ...drawn(Member), title: answerTitle, horizontal, percent },
  strict,
);

/** Charts display one x bucket and at most one split; they never re-aggregate rows. */
function datasetProblems(component: SeriesComponent, dataset: Grouped): string[] {
  const problems: string[] = [];
  if (dataset.grouping.length > 2) {
    problems.push(
      `${component.id} supports at most two grouping dimensions (x and one series split).`,
    );
  }
  if (component.x !== undefined && !dataset.grouping.includes(component.x)) {
    problems.push(
      `${component.id}'s x must name a grouping dimension in dataset ${component.dataset}.`,
    );
  }
  const nonMeasures = component.y.filter((name) => !dataset.measures.includes(name));
  if (nonMeasures.length > 0) {
    problems.push(
      `${component.id}'s y must name measures in dataset ${component.dataset}: ${nonMeasures.join(", ")}.`,
    );
  }
  return problems;
}

/**
 * Horizontal bars are for categories, which a line chart doesn't draw. Reference lines cross an
 * upright plot only, so horizontal bars take none.
 */
function horizontalProblems(component: SeriesComponent): string[] {
  if (component.horizontal !== true) {
    return [];
  }
  if (component.type === "line") {
    return [
      `${component.id} is a line chart, which can't be horizontal. Make it a bar chart, or remove horizontal.`,
    ];
  }
  return component.reference_lines === undefined
    ? []
    : [
        `${component.id} is horizontal, which draws no reference lines yet. Remove horizontal, or its reference_lines.`,
      ];
}

/**
 * A right axis is a line chart's: it takes some of the chart's
 * measures and leaves the left axis the others. A reference line would sit on one axis only, so a
 * chart with two takes none.
 */
function rightAxisProblems(component: SeriesComponent): string[] {
  const { id, y, right } = component;
  if (right === undefined) {
    return [];
  }
  if (component.type !== "line") {
    return [
      `${id} is a ${component.type} chart, which has one axis. Make it a line chart, or remove right.`,
    ];
  }
  const unshown = right.filter((name) => !y.includes(name));
  return [
    ...(unshown.length === 0
      ? []
      : [`${id}'s right must name measures in its y: ${unshown.join(", ")}.`]),
    ...(y.every((name) => right.includes(name))
      ? [`${id} puts every measure on the right axis. Leave at least one of its y out of right.`]
      : []),
    ...(component.reference_lines === undefined
      ? []
      : [
          `${id} has a right axis, which draws no reference lines yet. Remove right, or its reference_lines.`,
        ]),
  ];
}

/** Only a line or an area draws each series as a line of its own, which can be dashed. */
function strokeProblems(component: SeriesComponent): string[] {
  const dashable = component.type === "line" || component.type === "area";
  return component.strokes === undefined || dashable
    ? []
    : [
        `${component.id} is a ${component.type} chart, which draws no lines to dash. Make it a line or an area chart, or remove strokes.`,
      ];
}

/**
 * A chart no dimension splits names its series by measure, so a color or a stroke for anything
 * else is a typo. A split chart names them by the dimension's values, which come and go with the data.
 */
function styleProblems(component: SeriesComponent, dataset: Grouped): string[] {
  const { id, y } = component;
  // One grouping dimension is the chart's x. A second splits it.
  if (dataset.grouping.length > 1) {
    return [];
  }
  return [
    ...unshownProblems(id, "sets a color for", Object.keys(component.colors ?? {}), y),
    ...unshownProblems(id, "sets a stroke for", Object.keys(component.strokes ?? {}), y),
  ];
}

/** Time reads left to right, so it can't be the x of horizontal bars. With no x, time is the x. */
function overTimeProblems(component: SeriesComponent, dataset: Grouped): string[] {
  const { x } = component;
  const overTime = x === undefined ? dataset.time !== undefined : x === dataset.time;
  return component.horizontal === true && component.type !== "line" && overTime
    ? [
        `${component.id}'s x is time, which reads left to right, so it can't be horizontal. Remove horizontal, or set x to a dimension that isn't time.`,
      ]
    : [];
}

/** Only stacked_bar and stacked_area take percent: true, with neither y_axis nor reference_lines. */
function percentProblems(component: SeriesComponent): string[] {
  if (component.percent !== true) {
    return [];
  }
  if (component.type !== "stacked_bar" && component.type !== "stacked_area") {
    return [
      `${component.id} is a ${component.type} chart, which can't be 100% stacked. Make it a stacked_bar or stacked_area chart, or remove percent.`,
    ];
  }
  return [
    ...(component.y_axis === undefined
      ? []
      : [
          `${component.id} is 100% stacked, which fixes its value axis to 0%–100% and takes no y_axis. Remove percent, or its y_axis.`,
        ]),
    ...(component.reference_lines === undefined
      ? []
      : [
          `${component.id} is 100% stacked, which draws no reference lines. Remove percent, or its reference_lines.`,
        ]),
  ];
}

/** The options as an answer carries them, when the chart sets them. */
const options = ({
  horizontal: sideways,
  percent: normalized,
  right,
}: SeriesComponent): { horizontal?: boolean; percent?: boolean; right?: string[] } => ({
  ...(sideways === undefined ? {} : { horizontal: sideways }),
  ...(normalized === undefined ? {} : { percent: normalized }),
  ...(right === undefined ? {} : { right }),
});

function bind(component: SeriesComponent): Bound<Static<typeof answer>> {
  const { x, y } = component;
  const fields = [...(x === undefined ? [] : [x]), ...y];
  return {
    fields,
    fieldProblems: [
      ...fieldNamingProblems(component, y),
      ...horizontalProblems(component),
      ...percentProblems(component),
      ...rightAxisProblems(component),
      ...strokeProblems(component),
      ...referenceLineProblems(component),
      ...layerProblems(component),
      ...yAxisProblems(component),
    ],
    datasetProblems: (dataset) => [
      ...datasetProblems(component, dataset),
      ...overTimeProblems(component, dataset),
      ...styleProblems(component, dataset),
    ],
    derivedProblems: [],
    // A chart with no x shows its groups first.
    shown: chartShown(x, y),
    answer: {
      type: component.type,
      ...(x === undefined ? {} : { x }),
      y,
      ...titled(component),
      ...options(component),
    },
  };
}

export const series = {
  schema,
  answer,
  types: TYPES,
  is: (component: { readonly type: string }): component is SeriesComponent =>
    isSeriesType(component.type) && !("placeholder" in component),
  /**
   * Whether the chart takes reference lines: an upright plot with one axis, as horizontalProblems
   * and rightAxisProblems require. The page asks this before it offers to add one.
   */
  takesReferenceLines: (component: SeriesComponent): boolean =>
    component.horizontal !== true && component.right === undefined && component.percent !== true,
  bind,
};
