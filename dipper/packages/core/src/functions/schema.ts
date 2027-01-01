// Saved Python functions (concept/functions.md): what they are called, what a run takes and
// returns, and a draft of one.
import { CustomCalculation } from "@dipper/contracts";
import Type, { type Static } from "typebox";
import { QueryInput, QueryResult } from "../cube/schema.ts";
import { draftBody } from "../drafts/schemas.ts";
import { OneRun } from "../loads/run-reader.ts";
import { strict } from "../strict.ts";

const PART = "[a-z][a-z0-9_]{0,63}";

/** An app's ID, as apps/<id>/ has it. */
const APP = "[a-z0-9]+(?:-[a-z0-9]+)*";

export const WORKSPACE_NAME = `^workspace\\.${PART}$`;

export const WorkspaceFunction = Type.String({
  pattern: WORKSPACE_NAME,
  description: "The function's name, workspace. and then lowercase words, such as workspace.ltv.",
});

export const FunctionName = Type.String({
  pattern: `^(?:builtins\\.${PART}\\.${PART}|workspace\\.${PART}|apps\\.${APP}\\.${PART})$`,
  description:
    "Where the function is and its name: builtins.stats.trend for one Dipper ships, workspace.ltv for one everyone here shares, or apps.<app>.<name> for one app's own.",
});

/** Rows Dipper reads for a function, through the same model and access as query.run. */
export const FunctionTable = Type.Object(
  {
    query: Type.Omit(QueryInput, ["sql", "total"]),
    includeIncomplete: Type.Optional(
      Type.Boolean({
        description:
          "Keep unfinished periods, and allow gaps between them. By default Dipper leaves unfinished ones out and refuses a series with a missing period.",
      }),
    ),
  },
  strict,
);
export type FunctionTable = Static<typeof FunctionTable>;

export const FunctionRunInput = Type.Object(
  {
    name: FunctionName,
    tables: Type.Optional(
      Type.Record(Type.String({ pattern: "^[A-Za-z_][A-Za-z0-9_]*$" }), FunctionTable, {
        description:
          "Each table the function takes, by argument name, usually data. The function gets every row the query gives, up to 200,000. Its columns are the query's: orders.net_revenue, and orders.ordered_at.week for a week. compareDateRange adds a column of that name.",
      }),
    ),
    params: Type.Optional(
      Type.Record(Type.String(), Type.Unknown(), {
        description:
          "Its other arguments, by name, such as { value: orders.net_revenue, time: orders.ordered_at.week }. function.list has each function's signature.",
      }),
    ),
    draft: Type.Optional(
      Type.Boolean({
        description: "Run the drafts you can see, of this function and of any it uses.",
      }),
    ),
    code: Type.Optional(
      Type.String({
        description:
          "The code an earlier run of a draft gave. Runs only while the function and all it uses are still exactly that. A routine that runs a draft needs it.",
      }),
    ),
  },
  strict,
);
export type FunctionRunInput = Static<typeof FunctionRunInput>;

/** The command that saves a function's table in the warehouse. */
export const WRITE = "function.write";

export const FunctionWriteInput = Type.Object(
  {
    ...FunctionRunInput.properties,
    table: Type.String({
      pattern: "^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$",
      maxLength: 64,
      description:
        "The table of raw_functions to write, such as churn_scores. What it holds now is replaced.",
    }),
    result: Type.Optional(
      Type.String({
        minLength: 1,
        description:
          "Which table the function returns to write, by name. Needed when it returns several.",
      }),
    ),
  },
  strict,
);
export type FunctionWriteInput = Static<typeof FunctionWriteInput>;

/** Beside anything an AI model wrote part of, wherever it is shown. */
export const AI_NOTE = "AI wrote part of this. Check it before relying on it.";

/** What the person is told of a list that stops where the function needs a reply. */
export const LATER_STEPS =
  "What it does after that depends on what the tool answers, so it can’t be listed yet.";

/** What a function would change in other tools, from a dry run (concept/connections.md#making-changes). */
export const Proposed = Type.Object({
  requests: Type.Array(Type.String(), {
    description:
      "Each change it asked for, in order. None was made. With none, there is nothing to apply.",
  }),
  code: Type.String({
    description:
      "Names the function's code as it ran, for function.apply. It differs once any of it changes.",
  }),
  tools: Type.Optional(
    Type.Array(Type.String(), {
      description:
        "The tools it can change: connections that make changes, and MCP servers. Chats from before this was kept have none.",
    }),
  ),
  passes: Type.Optional(
    Type.String({
      description: "That it can pass what it reads in one tool to another, when it uses several.",
    }),
  ),
  waits: Type.Optional(
    Type.Literal(true, {
      description:
        "The run stopped where the function needs the reply to a change it hasn't made, so later steps aren't listed. That is no error.",
    }),
  ),
});
export type Proposed = Static<typeof Proposed>;

/** What function.run and ai.ask return. It is worked out from governed rows, and not governed itself. */
export const FunctionResult = Type.Object(
  {
    label: CustomCalculation,
    function: Type.String(),
    draft: Type.Optional(Type.Literal(true)),
    code: Type.Optional(
      Type.String({ description: "Names a draft's code as it ran, for a routine that runs it." }),
    ),
    ai: Type.Optional(Type.Literal(true, { description: "An AI model wrote part of it." })),
    summary: Type.Optional(Type.String({ description: "The answer in a sentence or two." })),
    warnings: Type.Array(Type.String()),
    values: Type.Record(Type.String(), Type.Unknown(), {
      description: "Whatever it returned that isn't a table, by name.",
    }),
    tables: Type.Record(Type.String(), QueryResult),
    changes: Type.Optional(Proposed),
    ms: Type.Integer({ minimum: 0 }),
  },
  strict,
);
export type FunctionResult = Static<typeof FunctionResult>;

/** What a function's command gives for one still going: its run, which goes on by itself. */
export const StartedFunction = Type.Object(
  { run: OneRun },
  {
    description:
      "It is still going after 20 seconds, so it goes on by itself. run.get has its result once it ends.",
  },
);
export type StartedFunction = Static<typeof StartedFunction>;

/** The most of one function's source. */
const SOURCE_LIMIT = 100_000;

export const FunctionDraft = Type.Object(
  {
    name: WorkspaceFunction,
    source: Type.String({
      minLength: 1,
      maxLength: SOURCE_LIMIT,
      description:
        'The whole Python file. It opens with a docstring that says what the function answers, its first line a summary, then defines run(...). Give each argument a type: pd.DataFrame for a table, and str, int, bool, list[str] and so on for the rest. Dipper refuses a value that does not fit its type, and an argument without a type takes any value. A column is named by an argument, never written in. run returns a DataFrame, or a dict of summary, warnings, any values, and any DataFrames by name. RETURNS = {"rows": ["cluster"]} lists the columns each table must have. dipper.function("builtins.stats.trend") returns another function to call: write its name out. pandas, NumPy, SciPy, statsmodels, scikit-learn and DuckDB are installed. Read a built-in with function.get for how a good one is made.',
    }),
  },
  strict,
);
export type FunctionDraft = Static<typeof FunctionDraft>;

export const FunctionDraftBody = draftBody(FunctionDraft);
export type FunctionDraftBody = Static<typeof FunctionDraftBody>;

/** Set on the context of a function's own run. */
export interface FunctionRun {
  /** Fires when it should end: someone stopped it, the server stops, or it has to wait its turn. */
  readonly signal: AbortSignal;
  /** Whether it may have changed something in another tool, so it can't start over. */
  changing: boolean;
}
