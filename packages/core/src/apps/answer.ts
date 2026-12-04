// A chat answer (concept/chat.md#answers): one dataset drawn by one governed component, with a
// plain line saying what was asked. It is a one-component app that was never saved, so the chat
// draws it with the components apps use, and Add to app copies its parts into a draft.
import { strict } from "../strict.ts";
import Type, { type Static } from "typebox";
import { QueryResult, ROW_LIMIT } from "../cube/schema.ts";
import { DatasetResult, type Dates } from "./result.ts";
import { Field, Title } from "./kinds/parts.ts";
import { InputValues } from "./inputs.ts";
import { AnswerComponent, DATA_KINDS } from "./kinds/index.ts";
import { App, AppId, CubeDataset, Input, Name } from "./schema.ts";

/** The name of an answer's dataset and of its component, in the app that holds them. */
export const ANSWER = "answer";

/** The rows an answer's dataset returns when it sets no limit. A chat shows no more. */
export const ANSWER_ROWS = 500;

const line = Type.String({
  minLength: 1,
  maxLength: 200,
  description:
    'One plain-language line describing the query, such as "Net revenue by week, last 8 weeks, all channels."',
});

/** What an answer is made of, and what Add to app copies into an app. */
const parts = {
  inputs: Type.Optional(
    Type.Record(Name, Input, {
      description:
        "Inputs the dataset reads, as in an app: a date_range with its default for the period asked about.",
    }),
  ),
  dataset: CubeDataset,
  component: AnswerComponent,
};

export const AnswerParts = Type.Object(parts, strict);
export type AnswerParts = Static<typeof AnswerParts>;

export const AnswerRequest = Type.Object({ line, ...parts }, strict);
export type AnswerRequest = Static<typeof AnswerRequest>;

/** A component of a published app to show as the answer (concept/chat.md, "Verified answers"). */
export const VerifiedRequest = Type.Object(
  {
    line,
    app: AppId,
    component: Type.Intersect([Name], {
      description: `The ID of a ${DATA_KINDS} component in the app's layout.`,
    }),
    inputs: Type.Optional(InputValues),
  },
  strict,
);
export type VerifiedRequest = Static<typeof VerifiedRequest>;

const ChartAnalysis = Type.Object(
  { grouping: Type.Array(Field, { minItems: 1, maxItems: 2 }) },
  strict,
);

/** What the chat keeps to draw the answer again. */
export const Answer = Type.Object({
  line: Type.String(),
  analysis: Type.Optional(ChartAnalysis),
  source: Type.Optional(
    Type.Object(
      { app: AppId, title: Type.String() },
      { description: "The published app the answer's component is from, which the chat links to." },
    ),
  ),
  app: Type.Intersect([App], {
    description: "The answer as a one-component app: its inputs, its dataset, and its component.",
  }),
  result: DatasetResult,
});
export type Answer = Static<typeof Answer>;

export const CHART_SERIES_LIMIT = 32;
export const CHART_CELL_LIMIT = 50_000;

const ChartPresentation = Type.Object(
  {
    type: Type.Enum(["line", "bar"]),
    title: Type.Optional(Title),
    x: Field,
    y: Type.Array(Field, { minItems: 1, maxItems: CHART_SERIES_LIMIT, uniqueItems: true }),
    by: Type.Optional({ ...Field, description: "A column whose values each get a series." }),
  },
  strict,
);

const Cohort = Type.String({ minLength: 1, maxLength: 200 });

export const ChartRequest = Type.Object(
  {
    line,
    source: Type.Union([
      Type.Object(
        {
          ref: Type.String({
            pattern: "^q[0-9a-f]{5}$",
            description: "The existing result's name in this conversation, such as q3f9a1.",
          }),
        },
        strict,
      ),
      Type.Object(
        {
          table: Type.Object(
            {
              ...QueryResult.properties,
              rows: { ...QueryResult.properties.rows, minItems: 1, maxItems: ROW_LIMIT },
            },
            strict,
          ),
        },
        strict,
      ),
    ]),
    chart: ChartPresentation,
    cohorts: Type.Optional(
      Type.Object(
        { selected: Cohort, population: Cohort },
        {
          ...strict,
          description:
            "Series for the selected group and the broader population. Use values of by, or y column names when there is no by.",
        },
      ),
    ),
  },
  strict,
);
export type ChartRequest = Static<typeof ChartRequest>;

/** A result the current conversation already has, with scope metadata when known. */
export interface ChartResult {
  readonly table: QueryResult;
  readonly asOf?: string | null;
  readonly dates?: Dates | null;
  readonly note?: string | null;
}

export const AnswerChart = Type.Object({ ...Answer.properties, analysis: ChartAnalysis });
export type AnswerChart = Static<typeof AnswerChart>;
