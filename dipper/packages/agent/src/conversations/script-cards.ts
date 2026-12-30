// The cards of the functions a script ran (concept/functions.md#result). They are kept in
// the result's details, which are saved with it and which only the chat reads: whole tables would
// fill the AI model's context.
import { FunctionResult, type ScriptCall } from "@dipper/core";
import type { ToolExecutionResult } from "@earendil-works/pi-durable";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { CODE_RUN } from "../content/command-names.ts";
import { tableKindOf } from "../content/result-label.ts";
import { objectOf } from "./message-entry.ts";
import { withText } from "../content/blocks.ts";

/** The most cards one script shows, and the most rows each table keeps. */
const MOST_CARDS = 10;
const MOST_ROWS = 500;

const Cards = Type.Object({
  analyses: Type.Array(FunctionResult),
  /** How many earlier cards were left out. */
  analysesLeftOut: Type.Optional(Type.Integer({ minimum: 1 })),
});
type Cards = Static<typeof Cards>;

type Table = FunctionResult["tables"][string];

/** The table with at most MOST_ROWS rows. Unusual ones stay first, since they are what it is for. */
function shortened(table: Table): Table {
  if (table.rows.length <= MOST_ROWS) {
    return table;
  }
  const unusual = table.rows.filter((row) => row["unusual"] === true);
  const kept = new Set([...new Set([...unusual, ...table.rows])].slice(0, MOST_ROWS));
  return { ...table, rows: table.rows.filter((row) => kept.has(row)), truncated: true };
}

/** A function's result as its card keeps it. */
export const card = (result: FunctionResult): FunctionResult => ({
  ...result,
  tables: Object.fromEntries(
    Object.entries(result.tables).map(([name, table]) => [name, shortened(table)]),
  ),
});

/** The result with the cards of the functions these calls ran, and a note of any left out. */
export function withScriptCards(
  calls: readonly ScriptCall[],
  result: ToolExecutionResult,
): ToolExecutionResult {
  const found = calls.flatMap(({ command, result: made }) =>
    tableKindOf(command) === "function" && Value.Check(FunctionResult, made) ? [made] : [],
  );
  if (found.length === 0) {
    return result;
  }
  const left = Math.max(0, found.length - MOST_CARDS);
  const cards: Cards = {
    analyses: found.slice(left).map(card),
    ...(left === 0 ? {} : { analysesLeftOut: left }),
  };
  const kept = { ...result, details: objectOf(cards) };
  return left === 0
    ? kept
    : withText(
        kept,
        `The chat shows the cards of the last ${String(MOST_CARDS)} of the ${String(found.length)} functions this script ran, and says that ${String(left)} were left out.`,
      );
}

/** The cards a code run's saved details hold. Conversations from before scripts kept them have none. */
export const cardsIn = (tool: string, details: unknown): Partial<Cards> =>
  tool === CODE_RUN && Value.Check(Cards, details) ? details : {};
