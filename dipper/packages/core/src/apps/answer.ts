// A chat answer (concept/chat.md#answers): one dataset drawn by one governed component, with a
// plain line saying what was asked. It is a one-component app that was never saved, so the chat
// draws it with the components apps use, and Add to app copies its parts into a draft.
import { strict } from "../strict.ts";
import Type, { type Static } from "typebox";
import { QueryResult, ROW_LIMIT } from "../cube/schema.ts";
import { SkillName } from "../skills/summary.ts";
import {
  DatasetResult,
  type Dates,
  Field,
  How,
  Title,
  AnswerComponent,
  App,
  AppId,
  custom,
  CubeDataset,
  Input,
  Name,
} from "@dipper/contracts";

/** The name of an answer's dataset and of its component, in the app that holds them. */
export const ANSWER = "answer";

/** The rows an answer shows when its dataset sets no limit. It says when there are more. */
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

/** The columns a chart groups by. A table has none. */
const ChartAnalysis = Type.Object({ grouping: Type.Array(Field, { maxItems: 2 }) }, strict);

/** What the chat keeps to draw the answer again. */
export const Answer = Type.Object({
  line: Type.String(),
  analysis: Type.Optional(ChartAnalysis),
  // Older conversations link the saved answer back to its dashboard.
  source: Type.Optional(Type.Object({ app: AppId, title: Type.String() })),
  app: Type.Intersect([App], {
    description: "The answer as a one-component app: its inputs, its dataset, and its component.",
  }),
  result: DatasetResult,
});
export type Answer = Static<typeof Answer>;

/**
 * A chart or table the agent showed as an answer: the drawing as a one-component app,
 * its source if published or grouping if computed, its rows as they were then, and the
 * time up to which they were complete, or null when that isn't known.
 */
export const ShownAnswer = Type.Object({
  ...Answer.properties,
  asOf: Type.Union([Type.String(), Type.Null()]),
});
export type ShownAnswer = Static<typeof ShownAnswer>;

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

const TablePresentation = Type.Object(
  {
    type: Type.Literal("table"),
    title: Type.Optional(Title),
    skill: Type.Optional({
      ...SkillName,
      description:
        "The skill whose closing table this is. Its values are checked against the skill's output.",
    }),
  },
  { ...strict, description: "Every row of a named result, as a table. Typed rows can't be one." },
);

/** A shared component over a named result, which it draws as it would a dataset. */
const SharedPresentation = custom.answer;

const Cohort = Type.String({ minLength: 1, maxLength: 200 });

/** An earlier result in the conversation, by the name its label gave it. */
export const ResultRef = Type.String({
  pattern: "^q[0-9a-f]{5}(-[1-9][0-9]?)?$",
  description:
    "The existing result's name in this conversation, such as q3f9a1, or q3f9a1-2 for the second query a code run showed.",
});

export const ChartRequest = Type.Object(
  {
    line,
    how: How,
    source: Type.Union([
      Type.Object({ ref: ResultRef }, strict),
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
    chart: Type.Union([ChartPresentation, TablePresentation, SharedPresentation]),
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
export type ChartPresentation = Static<typeof ChartPresentation>;
export type TablePresentation = Static<typeof TablePresentation>;
export type SharedPresentation = Static<typeof SharedPresentation>;

/** A result the current conversation already has, with scope metadata when known. */
export interface ChartResult {
  readonly table: QueryResult;
  readonly asOf?: string | null;
  readonly dates?: Dates | null;
  readonly note?: string | null;
}

export const AnswerChart = Type.Object({ ...Answer.properties, analysis: ChartAnalysis });
export type AnswerChart = Static<typeof AnswerChart>;
