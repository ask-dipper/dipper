// The Analysis cards of the statistics a script ran (concept/statistics.md#result). They are kept in
// the result's details, which are saved with it and which only the chat reads: whole tables would
// fill the AI model's context.
import { AnalysisResult, type ScriptCall } from "@dipper/core";
import type { ToolExecutionResult } from "@earendil-works/pi-durable";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { CODE_RUN } from "../command-runtime/command-names.ts";
import { tableKindOf } from "../command-runtime/result-label.ts";
import { withText } from "../content/blocks.ts";

/** The most cards one script shows, and the most rows each keeps. */
const MOST_CARDS = 10;
const MOST_ROWS = 500;

const Cards = Type.Object({
  analyses: Type.Array(AnalysisResult),
  /** How many earlier cards were left out. */
  analysesLeftOut: Type.Optional(Type.Integer({ minimum: 1 })),
});
type Cards = Static<typeof Cards>;

/** The result with at most MOST_ROWS rows. The card lists unusual periods, so those stay first. */
function shortened(result: AnalysisResult): AnalysisResult {
  const { table } = result;
  if (table.rows.length <= MOST_ROWS) {
    return result;
  }
  const unusual = table.rows.filter((row) => row["unusual"] === true);
  const kept = new Set([...new Set([...unusual, ...table.rows])].slice(0, MOST_ROWS));
  const rows = table.rows.filter((row) => kept.has(row));
  return { ...result, table: { ...table, rows, truncated: true } };
}

/** The result with the cards of the statistics these calls ran, and a note of any left out. */
export function withScriptCards(
  calls: readonly ScriptCall[],
  result: ToolExecutionResult,
): ToolExecutionResult {
  const found = calls.flatMap(({ command, result: made }) =>
    tableKindOf(command) === "analysis" && Value.Check(AnalysisResult, made) ? [made] : [],
  );
  if (found.length === 0) {
    return result;
  }
  const left = Math.max(0, found.length - MOST_CARDS);
  const cards: Cards = {
    analyses: found.slice(left).map(shortened),
    ...(left === 0 ? {} : { analysesLeftOut: left }),
  };
  const kept = { ...result, details: cards };
  return left === 0
    ? kept
    : withText(
        kept,
        `The chat shows the cards of the last ${String(MOST_CARDS)} of the ${String(found.length)} statistics this script ran, and says that ${String(left)} were left out.`,
      );
}

/** The cards a code run's saved details hold. Conversations from before scripts kept them have none. */
export const cardsIn = (tool: string, details: unknown): Partial<Cards> =>
  tool === CODE_RUN && Value.Check(Cards, details) ? details : {};
