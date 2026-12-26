// ai.ask (concept/functions.md#ai-columns): a fast AI model fills in new columns for rows that
// already exist. It can call nothing, so text in the rows can at worst get a silly value written.
import { CUSTOM_CALCULATION } from "@dipper/contracts";
import Type, { type Static } from "typebox";
import {
  ASK_RULES,
  ASK_ROWS,
  answerFor,
  numbered,
  tableOf,
  valuesFor,
  writtenColumn,
} from "../ai-calls/ask-columns.ts";
import { OutputColumns } from "../ai-calls/output.ts";
import { askQuick } from "../ai-calls/quick.ts";
import { ResultRef } from "../apps/answer.ts";
import { defineCommand, type Context } from "../command.ts";
import { Cell, type QueryResult } from "../cube/schema.ts";
import { CommandError } from "../errors.ts";
import { AI_NOTE, FunctionResult } from "../functions/schema.ts";
import { waitListener } from "../gate.ts";
import { inTurn } from "../in-turn.ts";
import { kept, needsWebServer } from "../kept.ts";
import { strict } from "../strict.ts";
import { maskForModel } from "../surface.ts";

/** Both tries together. A script waits 60 seconds at most for the calls it makes. */
const TIME_LIMIT_MS = 50_000;

const AskInput = Type.Object(
  {
    ask: Type.String({
      minLength: 1,
      maxLength: 2000,
      description: "What to work out for each row, such as a short name for each customer group.",
    }),
    source: Type.Union([
      Type.Object({ ref: ResultRef }, strict),
      Type.Object(
        { rows: Type.Array(Type.Record(Type.String(), Cell), { maxItems: ASK_ROWS }) },
        { ...strict, description: "The rows themselves, from a script or the CLI." },
      ),
    ]),
    columns: OutputColumns,
  },
  strict,
);
type AskInput = Static<typeof AskInput>;

interface Source {
  readonly table: QueryResult;
  readonly asOf?: string | null;
}

async function sourceOf({ source }: AskInput, context: Context): Promise<Source> {
  if ("rows" in source) {
    if (context.surface.name === "chat") {
      throw new CommandError(
        "invalid_input",
        "Name an earlier result with ref instead of typing its rows. A script passes rows.",
      );
    }
    return { table: tableOf(source.rows) };
  }
  const found = await context.chartResult?.(source.ref);
  if (found === undefined) {
    throw new CommandError("not_found", "That result has no saved table in this conversation.");
  }
  return found;
}

/** The new values, one object for each row. */
async function written({ ask, columns }: AskInput, table: QueryResult, ctx: Context) {
  const writer = ctx.quickWriter;
  if (writer === undefined) {
    throw needsWebServer(ctx, "Asking an AI model", "Chat is off, so no AI model can answer.");
  }
  const ledger = kept(ctx.ledger, "AI model use is");
  const mask = await maskForModel(ctx);
  const question = {
    rules: ASK_RULES,
    ask,
    source: "ai.ask",
    data: mask(numbered(table, columns)),
    answer: answerFor(columns),
    maxTokens: 6000,
    ms: TIME_LIMIT_MS,
    stop: ctx.signal,
  };
  const key = `ask:${ctx.libraryDir ?? ctx.repoDir}:${ctx.person.email.toLowerCase()}`;
  // A script's own minute stands still while the model answers, as it does for a busy warehouse.
  const waited = waitListener()?.();
  try {
    const answer = await inTurn(key, ctx.signal, async () =>
      askQuick({ ctx, ledger, writer }, "ask", question, valuesFor(columns, table.rows.length)),
    );
    if ("code" in answer) {
      throw new CommandError(answer.code, answer.why);
    }
    return answer.value;
  } finally {
    waited?.();
  }
}

export const aiAsk = defineCommand({
  name: "ai.ask",
  description:
    "Asks a fast AI model to fill in new columns for rows that already exist, such as a name for each customer group or a theme for each comment, and returns the same rows with those columns, labeled Custom calculation and marked as written by AI. The model sees only the rows and can use no command. Each row comes back once, checked against the columns you declare. It counts toward the monthly AI limits.",
  guidance:
    "Use it to put words to rows, never for a number Dipper can calculate. Refer to an earlier result by name in chat. In a script pass every row in one call. Up to 200 rows for short choices, or about 110 for free text.",
  example: {
    ask: "Give each customer group a short name a marketer would use.",
    source: { ref: "q3f9a1" },
    columns: [{ name: "group_name", type: "string", about: "Two or three words" }],
  },
  input: AskInput,
  output: FunctionResult,
  // It changes nothing, but it spends money, so whoever may only read can't use it.
  effects: "write",
  unasked: true,
  mcp: false,
  role: "viewer",
  run: async (input, context) => {
    const { table, asOf } = await sourceOf(input, context);
    const started = performance.now();
    const values = table.rows.length === 0 ? [] : await written(input, table, context);
    return {
      result: {
        label: CUSTOM_CALCULATION,
        function: "ai.ask",
        ai: true as const,
        warnings: [AI_NOTE],
        values: {},
        tables: {
          rows: {
            columns: [...table.columns, ...input.columns.map(writtenColumn)],
            rows: table.rows.map((row, at) => ({ ...row, ...values[at] })),
            truncated: false,
          },
        },
        ms: Math.round(performance.now() - started),
      },
      ...(asOf === undefined ? {} : { asOf }),
    };
  },
});
