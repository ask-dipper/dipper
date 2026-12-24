// A KPI (concept/apps.md#components): one value of its dataset shown large. A number says how it
// changed against the comparison; a date, a time, or text, such as the latest order's time, shows
// as it is, and a time can say how long ago it was (`ago`). For a number: how it changed against the
// comparison, and with `sparkline`, a small line of it over its dates (../sparkline.ts). The
// comparison is the date filter's period, or with `compare`, any other value: another column,
// another row, another dataset's number, or a fixed number (../kpi-compare.ts).
import { strict } from "../../strict.ts";
import Type, { type Static } from "typebox";
import { BETTER, Member } from "../../cube/schema.ts";
import {
  answerTitle,
  common,
  Field,
  format,
  Name,
  titled,
  type Bound,
  type DataKindFacts,
} from "./parts.ts";

const TYPE = "kpi";

/** The longest name a comparison takes: it shares a line under the number. */
const LONGEST_COMPARE_LABEL = 60;

/** The most rows down a dataset a comparison reads. */
const LAST_COMPARE_ROW = 1000;

const Compare = Type.Object(
  {
    label: Type.String({
      pattern: "^\\S([^\\n\\r]*\\S)?$",
      maxLength: LONGEST_COMPARE_LABEL,
      description:
        'What the number is compared with, in plain words, shown after "vs." under the change, such as usual by this hour, budget, or last week.',
    }),
    field: Type.Optional({
      ...Field,
      description:
        "The column the comparison value comes from, such as a budget column beside the actual. Left out, the KPI's own field.",
    }),
    dataset: Type.Optional({
      ...Name,
      description: "The dataset the comparison value comes from. Left out, the KPI's own dataset.",
    }),
    row: Type.Optional(
      Type.Integer({
        minimum: 1,
        maximum: LAST_COMPARE_ROW,
        description:
          "The row the comparison value comes from, counted from 1 in the dataset's order. The KPI's number is row 1, so row: 2 compares with the next row, such as the week before in a dataset ordered newest first. Left out, row 1.",
      }),
    ),
    value: Type.Optional(
      Type.Number({
        description:
          "A fixed number to compare with, such as a target. It takes no field, dataset, or row.",
      }),
    ),
  },
  {
    ...strict,
    description:
      "Compares the KPI's number with any other value, in place of the date filter's comparison period: another column of its row, such as { field: budget, label: budget }, another row of its dataset, such as { row: 2, label: the week before }, another dataset's number, such as { dataset: goals, field: goal, label: goal }, or a fixed number, such as { value: 250000, label: target }. Set one of field, dataset, row, or value. The card shows the change as it does against a period, and vs. and the label under it. The date filter's comparison stops at yesterday, so use compare for anything that includes today, such as today so far against the usual amount by this hour: a derived dataset returns both numbers as two columns of one row, and the KPI compares one with the other. Use it too for actual against a plan, one category against another, or the latest row against the one before. Take it off by setting compare to null.",
  },
);
export type KpiCompare = Static<typeof Compare>;

const schema = Type.Object(
  {
    ...common,
    type: Type.Literal(TYPE),
    dataset: Name,
    field: {
      ...Field,
      description:
        "The column shown large: a number, or a date, a time, or text from the first row, such as the latest order's time or the top product's name. Order the dataset so the row wanted comes first. A date and time shows with its clock. A value that isn't a number shows no change, so leave compare and sparkline off.",
    },
    compare: Type.Optional(Compare),
    homeBadge: Type.Optional(
      Type.String({
        minLength: 1,
        maxLength: 60,
        pattern: "^\\S([^\\n\\r]*\\S)?$",
        description:
          "Use one KPI per app to report work waiting on Home. Name the queue in plain words, such as Orders to review. Its dataset must give one row with a whole count at the app's default filters. Every viewer sees their own result.",
      }),
    ),
    dates: Type.Optional(
      Type.Boolean({
        description:
          "True to name the dates the number covers under it. Left out, the card shows none.",
      }),
    ),
    sparkline: Type.Optional(
      Type.Union([Type.Boolean(), Name], {
        description:
          "A small line under the number over its dates, dashed beneath for the comparison. true splits the KPI's own dataset by day, week, or month, picked from how long the dates are; it needs a Cube dataset with a timeDimension and no other grouping. For a derived dataset, name a dataset instead, with the KPI's field over rows by date and the same date input. The number itself never comes from the line.",
      }),
    ),
    ago: Type.Optional(
      Type.Boolean({
        description:
          "For a field that is a date and time, such as the latest order's: true writes how long ago it was under it, such as 12 minutes ago.",
      }),
    ),
    format,
    better: Type.Optional(
      Type.Enum(BETTER, {
        description:
          "Whether a higher or a lower number is good, which colors the change against the comparison. A metric has its own in the model, so set it for a derived dataset's column with a new name, which has none and shows its change gray until it is set.",
      }),
    ),
  },
  strict,
);
type Kpi = Static<typeof schema>;

const answer = Type.Object(
  { type: Type.Literal(TYPE), field: Member, title: answerTitle },
  { ...strict, description: "One number: a measure of a dataset with one row." },
);

/** A KPI with a sparkline is taller, to fit the line under its number: new, or given one later. */
export const TRENDED_KPI = { w: 4, h: 11 } as const;

/** A KPI holds its number, change and comparison, and a new one takes a third of the width. */
const types: Readonly<Record<Kpi["type"], DataKindFacts>> = {
  kpi: {
    smallest: { w: 2, h: 8 },
    usual: { w: 4, h: 8 },
    hint: "kpi for one number worth showing large, or one value of the first row, such as the latest order's time",
  },
};

export const kpi = {
  schema,
  answer,
  types,
  is: (component: { readonly type: string }): component is Kpi =>
    component.type === TYPE && !("placeholder" in component),
  bind: (component: Kpi): Bound<Static<typeof answer>> => ({
    fields: [component.field],
    fieldProblems: [],
    datasetProblems: () => [],
    derivedProblems: [],
    shown: () => [component.field],
    answer: { type: TYPE, field: component.field, ...titled(component) },
  }),
};

/** What a KPI's sparkline reads. */
export interface SparklineSource {
  /** The KPI's own dataset for `sparkline: true`, or the dataset the sparkline names. */
  readonly dataset: string;
  /** Whether the dataset is split by date for the line, as `sparkline: true` asks. */
  readonly split: boolean;
}

/** What the component's sparkline reads, or undefined unless it is a KPI with one. */
export function sparklineSource(component: { readonly type: string }): SparklineSource | undefined {
  if (!kpi.is(component) || component.sparkline === undefined || component.sparkline === false) {
    return undefined;
  }
  return component.sparkline === true
    ? { dataset: component.dataset, split: true }
    : { dataset: component.sparkline, split: false };
}

/** Where a KPI's `compare` reads its value: a cell of a dataset, or a fixed number. */
export type CompareSource =
  | { readonly dataset: string; readonly field: string; /** From 0. */ readonly row: number }
  | { readonly value: number };

/** Where the component's `compare` reads its value, or undefined unless it is a KPI with one. */
export function compareSource(component: { readonly type: string }): CompareSource | undefined {
  if (!kpi.is(component) || component.compare === undefined) {
    return undefined;
  }
  const { value, dataset, field, row } = component.compare;
  if (value !== undefined) {
    return { value };
  }
  return {
    dataset: dataset ?? component.dataset,
    field: field ?? component.field,
    row: (row ?? 1) - 1,
  };
}

/** The dataset a KPI's `compare` reads, or undefined when it has none or compares with a number. */
export function compareDataset(component: { readonly type: string }): string | undefined {
  const source = compareSource(component);
  return source === undefined || "value" in source ? undefined : source.dataset;
}

/**
 * The value a KPI's `compare` names, from the rows of the dataset it reads. Null when that row
 * has no number there.
 */
export function comparedValue(
  source: CompareSource,
  rows: readonly Readonly<Record<string, unknown>>[],
): number | null {
  if ("value" in source) {
    return source.value;
  }
  const cell = rows[source.row]?.[source.field];
  return typeof cell === "number" ? cell : null;
}
