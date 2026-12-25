// Saved Python functions (concept/functions.md): what they are called, what a run takes and
// returns, and a draft of one.
import Type, { type Static } from "typebox";
import { Cell, QueryInput, QueryResult } from "../cube/schema.ts";
import { draftBody } from "../drafts/schemas.ts";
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
const FunctionTable = Type.Object(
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

/** The most rows a call can hold. A query gives more. */
const CALL_ROWS = 10_000;

/** Rows that an earlier step or a script already has. */
const FunctionRows = Type.Object(
  { rows: Type.Array(Type.Record(Type.String(), Cell), { maxItems: CALL_ROWS }) },
  {
    ...strict,
    description:
      "The rows themselves, from a workflow's earlier step, a script or the CLI: 10,000 at most.",
  },
);
export type FunctionRows = Static<typeof FunctionRows>;

export const FunctionRunInput = Type.Object(
  {
    name: FunctionName,
    tables: Type.Optional(
      Type.Record(
        Type.String({ pattern: "^[A-Za-z_][A-Za-z0-9_]*$" }),
        Type.Union([FunctionTable, FunctionRows]),
        {
          description:
            "Each table the function takes, by argument name, usually data. The function gets every row the query gives, up to 200,000. Its columns are the query's: orders.net_revenue, and orders.ordered_at.week for a week. compareDateRange adds a column of that name.",
        },
      ),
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
  },
  strict,
);
export type FunctionRunInput = Static<typeof FunctionRunInput>;

/** Beside anything an AI model wrote part of, wherever it is shown. */
export const AI_NOTE = "AI wrote part of this. Check it before relying on it.";

/** What function.run and ai.ask return. It is Analysis: worked out from governed rows, not governed itself. */
export const FunctionResult = Type.Object(
  {
    label: Type.Literal("Analysis"),
    function: Type.String(),
    draft: Type.Optional(Type.Literal(true)),
    ai: Type.Optional(Type.Literal(true, { description: "An AI model wrote part of it." })),
    summary: Type.Optional(Type.String({ description: "The answer in a sentence or two." })),
    warnings: Type.Array(Type.String()),
    values: Type.Record(Type.String(), Type.Unknown(), {
      description: "Whatever it returned that isn't a table, by name.",
    }),
    tables: Type.Record(Type.String(), QueryResult),
    ms: Type.Integer({ minimum: 0 }),
  },
  strict,
);
export type FunctionResult = Static<typeof FunctionResult>;

/** The most of one function's source. */
const SOURCE_LIMIT = 100_000;

export const FunctionDraft = Type.Object(
  {
    name: WorkspaceFunction,
    source: Type.String({
      minLength: 1,
      maxLength: SOURCE_LIMIT,
      description:
        'The whole Python file. It opens with a docstring that says what the function answers, its first line a summary, then defines run(...) with a type on every argument: pd.DataFrame for a table, and str, int, bool, list[str] and so on for the rest. A column is named by an argument, never written in. run returns a DataFrame, or a dict of summary, warnings, any values, and any DataFrames by name. RETURNS = {"rows": ["cluster"]} lists the columns each table must have. dipper.function("builtins.stats.trend") returns another function to call: write its name out. pandas, NumPy, SciPy, statsmodels, scikit-learn and DuckDB are installed. Read a built-in with function.get for how a good one is made.',
    }),
  },
  strict,
);
export type FunctionDraft = Static<typeof FunctionDraft>;

export const FunctionDraftBody = draftBody(FunctionDraft);
export type FunctionDraftBody = Static<typeof FunctionDraftBody>;
