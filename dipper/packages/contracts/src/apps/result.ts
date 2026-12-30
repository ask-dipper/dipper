// What dataset.run, input.options, export.app, and view.screenshot return, as schemas with no Node
// modules, so browser code can parse them too.
import Type, { type Static } from "typebox";
import { Cell, Member, QueryResult } from "../cube/schema.ts";
import { Day } from "../dates/calendar.ts";
import { Compare } from "../dates/expression.ts";

const Period = Type.Object({
  first: Type.Union([Day, Type.Null()], {
    description: "The first day, or null for an open start.",
  }),
  last: Type.Union([Day, Type.Null()], { description: "The last day, or null for an open end." }),
});

export const Dates = Type.Object({
  match: Type.Enum(["in", "not_in", "null", "not_null"], {
    description: "Rows in the periods, rows outside them, or rows with or without a date.",
  }),
  periods: Type.Array(Period),
});
export type Dates = Static<typeof Dates>;

const { rows: Rows, truncated: Truncated } = QueryResult.properties;

/** The label on numbers that aren't governed. Chats saved before 2026-12-27 say Not governed or Analysis. */
export const CUSTOM_CALCULATION = "Custom calculation" as const;
export const CustomCalculation = Type.Enum([CUSTOM_CALCULATION, "Not governed", "Analysis"]);

/** On rows that Python worked out or that came straight from the warehouse, wherever they are shown. */
export const Ungoverned = Type.Object(
  {
    how: Type.Optional(
      Type.Array(Type.String(), {
        description:
          "How the numbers were worked out, a sentence for each calculation behind them.",
      }),
    ),
    warnings: Type.Array(Type.String()),
  },
  {
    additionalProperties: false,
    description:
      "Set when Python worked out any of the rows, or a notebook read them from the warehouse's own tables. They are not governed figures.",
  },
);
export type Ungoverned = Static<typeof Ungoverned>;

/** One mark for everything a card shows, or undefined when all of it is governed. */
export function marksOf(marks: readonly Ungoverned[]): Ungoverned | undefined {
  if (marks.length === 0) {
    return undefined;
  }
  const how = [...new Set(marks.flatMap((mark) => mark.how ?? []))];
  return {
    ...(how.length === 0 ? {} : { how }),
    warnings: [...new Set(marks.flatMap(({ warnings }) => warnings))],
  };
}

export const DatasetResult = Type.Object({
  columns: QueryResult.properties.columns,
  current: Type.Object({
    dates: Type.Union([Dates, Type.Null()]),
    rows: Rows,
    truncated: Truncated,
  }),
  comparison: Type.Union([
    Type.Object({ compare: Compare, dates: Dates, rows: Rows, truncated: Truncated }),
    Type.Null(),
  ]),
  note: Type.Union([Type.String(), Type.Null()], {
    description: "Why there is no comparison, when the viewer asked for one.",
  }),
  ungoverned: Type.Optional(Ungoverned),
  ran: Type.Optional(
    Type.Object(
      {
        at: Type.Union([Type.String(), Type.Null()], {
          description: "When it last ran, or null when it hasn't, so it has no rows.",
        }),
        changed: Type.Boolean({
          description: "Whether the step, or one it reads, changed or ran again since.",
        }),
      },
      { description: "Set on a notebook's step, whose rows are kept from its last run." },
    ),
  ),
  totals: Type.Optional(
    Type.Record(Type.String(), Cell, {
      description:
        "Each measure over all the current period's rows, asked of Cube without the grouping, when one of the app's tables over the dataset shows totals.",
    }),
  ),
});
export type DatasetResult = Static<typeof DatasetResult>;

/** The options of a select input, which input.options lists. */
export const OptionsResult = Type.Object({
  options: Type.Array(Type.String()),
  truncated: Type.Optional(
    Type.Boolean({
      description: "True when the dimension has more values. Pass search to find the others.",
    }),
  ),
});
export type OptionsResult = Static<typeof OptionsResult>;

/** One dimension value pinning an ad-hoc dataset slice (`notSet` when null). */
export const DatasetSlice = Type.Object(
  {
    member: Member,
    value: Type.Union([Type.String({ maxLength: 500 }), Type.Null()]),
  },
  { additionalProperties: false },
);
export type DatasetSlice = Static<typeof DatasetSlice>;

/** A Cube dimension that can split a dataset ad hoc. */
export const SplitDimension = Type.Object(
  {
    name: Type.String(),
    title: Type.String(),
    cube: Type.String(),
    cubeTitle: Type.String(),
  },
  { additionalProperties: false },
);
export type SplitDimension = Static<typeof SplitDimension>;

export const SplitDimensionsResult = Type.Object(
  { dimensions: Type.Array(SplitDimension) },
  { additionalProperties: false },
);
export type SplitDimensionsResult = Static<typeof SplitDimensionsResult>;

/** A file export.app made, ready to save or attach. */
export const ExportedFile = Type.Object({
  filename: Type.String({ description: "Such as weekly-sales.pdf or monthly-review.pptx." }),
  type: Type.Enum([
    "application/pdf",
    "image/png",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ]),
  base64: Type.String({ description: "The file's bytes in base64." }),
});
export type ExportedFile = Static<typeof ExportedFile>;

/**
 * A picture of an app or one component that view.screenshot took for the in-app agent, with what
 * it shows. The agent's AI model is sent the picture as an image, not as text.
 */
export const Screenshot = Type.Object({
  app: Type.String(),
  component: Type.Optional(Type.String()),
  inputs: Type.Record(Type.String(), Type.Unknown(), {
    description: "The input values the app was drawn with.",
  }),
  mimeType: Type.Literal("image/jpeg"),
  base64: Type.String({ description: "The picture's bytes in base64." }),
});
export type Screenshot = Static<typeof Screenshot>;
