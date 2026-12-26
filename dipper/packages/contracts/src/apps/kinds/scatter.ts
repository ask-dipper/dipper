// A scatter plot (concept/apps.md#components): one point per row of its dataset, at two number
// fields, colored by an optional grouping dimension. It can draw reference lines on either axis
// with names for the sections they make, and a trendline through its points, and space either axis by powers of ten.
import { strict } from "../../strict.ts";
import Type, { type Static, type TSchema } from "typebox";
import { Member, type Column } from "../../cube/schema.ts";
import {
  answerTitle,
  colors,
  columnOf,
  common,
  Field,
  fieldNamingProblems,
  format,
  formats,
  labels,
  Name,
  titled,
  unshownProblems,
  type Bound,
  type DataKindFacts,
  type Grouped,
} from "./parts.ts";
import { ScatterReferenceLines } from "./reference-lines.ts";
import { sectionProblems, Sections } from "./sections.ts";
import { Trendline, trendlineProblems } from "./trendline.ts";

const TYPE = "scatter";

const AXIS_SCALES = ["linear", "log"] as const;
export type AxisScale = (typeof AXIS_SCALES)[number];

/** The most fields a plot's tooltip adds, so it stays a glance. */
const MOST_TOOLTIP_FIELDS = 8;

const tooltip = Type.Optional(
  Type.Array(Field, {
    minItems: 1,
    maxItems: MOST_TOOLTIP_FIELDS,
    description:
      "More of the dataset's fields to write in a point's tooltip, under its x and y, in this order: measures or dimensions, such as [products.name, orders.count]. Each is named by labels and written by formats, as an axis is. Not x or y, which always show.",
  }),
);

/** The most fields a point's name joins, so it stays a line. */
const MOST_TITLE_FIELDS = 4;

const tooltipTitle = Type.Optional(
  Type.Array(Field, {
    minItems: 1,
    maxItems: MOST_TITLE_FIELDS,
    description:
      "The dataset's fields that name a point, in bold at the top of its tooltip, joined in this order: dimensions or measures, such as [products.name]. It is separate from group, which only colors: color by products.category and title by products.name. A field here isn't written again by tooltip. Any other dimension, the group too, shows only when tooltip lists it. Left out, a point is named by every dimension tooltip doesn't list.",
  }),
);

/** What a scatter plot draws, of an app's fields or of an answer's members. */
const drawn = <F extends TSchema>(field: F) => ({
  x: field,
  y: field,
  group: Type.Optional(field),
});

const schema = Type.Object(
  {
    ...common,
    type: Type.Literal(TYPE),
    dataset: Name,
    ...drawn(Field),
    x_scale: Type.Optional(
      Type.Enum(AXIS_SCALES, {
        description:
          "How x is spaced. log gives each power of ten the same width, so a few points far to the right don't crowd the rest together: use it when x runs over several powers of ten, such as units sold from 5 to 50,000. The tooltip and the axis still write the actual values. Every x must be above zero, or the plot stays linear and says why. Left out, linear.",
      }),
    ),
    y_scale: Type.Optional(
      Type.Enum(AXIS_SCALES, {
        description:
          "How y is spaced, as x_scale spaces x: log when y runs over several powers of ten and every y is above zero. With both set, a point twice as far along either axis is the same times larger wherever it starts.",
      }),
    ),
    format,
    formats,
    labels,
    colors,
    series_label: Type.Optional(
      Type.String({
        minLength: 1,
        description:
          "The name of a plot's one series, in its legend, when it has no group, such as Products. Left out, the series takes y's name. y's axis and tooltip keep y's name either way. A plot with a group takes none: its series are the group's values.",
      }),
    ),
    tooltip,
    tooltip_title: tooltipTitle,
    reference_lines: Type.Optional(ScatterReferenceLines),
    sections: Type.Optional(Sections),
    trendline: Type.Optional(Trendline),
  },
  strict,
);
export type ScatterComponent = Static<typeof schema>;

const answer = Type.Object(
  { type: Type.Literal(TYPE), ...drawn(Member), title: answerTitle },
  { ...strict, description: "Points at two numbers: measures or number dimensions." },
);

const types: Readonly<Record<ScatterComponent["type"], DataKindFacts>> = {
  scatter: {
    smallest: { w: 3, h: 12 },
    hint: "scatter to compare two numbers across a dimension's values",
  },
};

function datasetProblems(component: ScatterComponent, dataset: Grouped): string[] {
  const { id, x, y, group } = component;
  return [
    ...(x === y ? [`${id}'s x and y must be two different fields.`] : []),
    ...(group === undefined || dataset.grouping.includes(group)
      ? []
      : [`${id}'s group must name a grouping dimension in dataset ${component.dataset}.`]),
  ];
}

/** An axis may be a measure or a dimension, and only the column a dimension returns has its type. */
function unreadable(component: ScatterComponent, columns: readonly Column[]): string[] {
  return AXES.flatMap((axis) => {
    const column = columns.find(({ name }) => name === component[axis]);
    return column === undefined || column.type === "number"
      ? []
      : [`${component.id}'s ${axis}, ${column.name}, isn't a number.`];
  });
}

/** A tooltip adds fields to x and y, each once, and its title joins each field once. */
function tooltipProblems(component: ScatterComponent): string[] {
  const { id, tooltip: added = [], tooltip_title: title = [] } = component;
  const axes = (["x", "y"] as const).flatMap((axis) =>
    added.includes(component[axis])
      ? [`${id}'s tooltip already shows ${component[axis]}, its ${axis}. Remove it from tooltip.`]
      : [],
  );
  return [
    ...axes,
    ...repeated(added).map((field) => `${id}'s tooltip names ${field} more than once.`),
    ...repeated(title).map((field) => `${id}'s tooltip_title names ${field} more than once.`),
  ];
}

const repeated = (fields: readonly string[]): string[] => [
  ...new Set(fields.filter((field, index) => fields.indexOf(field) !== index)),
];

const AXES = ["x", "y"] as const;

/** A logarithmic axis has no place for zero or less, so it takes no line there. */
function logProblems(component: ScatterComponent): string[] {
  return AXES.flatMap((axis) => {
    const below = (component.reference_lines?.[axis] ?? []).flatMap((line) =>
      "value" in line && typeof line.value === "number" && line.value <= 0 ? [line.value] : [],
    );
    return component[`${axis}_scale`] !== "log" || below.length === 0
      ? []
      : [
          `${component.id}'s ${axis} axis is logarithmic, which has no place for a reference line at ${below.map(String).join(" or ")}. Set a value above zero, or remove ${axis}_scale.`,
        ];
  });
}

/** Only a plot with no group draws one series to name. */
function seriesLabelProblems({ id, group, series_label }: ScatterComponent): string[] {
  return group === undefined || series_label === undefined
    ? []
    : [
        `${id}'s series_label names the one series a plot with no group draws. With a group its series are the group's values: remove series_label.`,
      ];
}

function bind(component: ScatterComponent): Bound<Static<typeof answer>> {
  const { x, y, group } = component;
  const added = [...(component.tooltip_title ?? []), ...(component.tooltip ?? [])];
  const drawnFields = { x, y, ...(group === undefined ? {} : { group }) };
  const fields = [...new Set([...Object.values(drawnFields), ...added])];
  const written = [...new Set([x, y, ...added])];
  return {
    fields,
    fieldProblems: [
      ...fieldNamingProblems(component, written),
      ...tooltipProblems(component),
      ...seriesLabelProblems(component),
      // With no group its points are one series, named by y. A group's values come and go.
      ...(group === undefined
        ? unshownProblems(component.id, "sets a color for", Object.keys(component.colors ?? {}), [
            y,
          ])
        : []),
      ...trendlineProblems(component),
      ...logProblems(component),
      ...sectionProblems(component),
    ],
    derivedProblems: [],
    datasetProblems: (dataset) => datasetProblems(component, dataset),
    // Its group is a grouping dimension, which a time bucket returns under its granularity.
    shown: (columns) => [
      ...new Set([
        x,
        y,
        ...(group === undefined ? [] : [columnOf(columns, group)]),
        ...added.map((field) => columnOf(columns, field)),
      ]),
    ],
    unreadable: (columns) => unreadable(component, columns),
    answer: { type: TYPE, ...drawnFields, ...titled(component) },
  };
}

export const scatter = {
  schema,
  answer,
  types,
  is: (component: { readonly type: string }): component is ScatterComponent =>
    component.type === TYPE,
  bind,
  unreadable,
};
