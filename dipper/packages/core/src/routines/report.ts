// The result of a routine's task in words, for its owner's Inbox. It says what a function answered
// and shows the first rows of a table.
import { columnLabel, counted, formatCell, nameInWords } from "@dipper/contracts";
import { Value } from "typebox/value";
import { DynamicSummaryResult } from "../apps/summary-result.ts";
import { QueryResult } from "../cube/schema.ts";
import { AppliedResult } from "../connections/schema.ts";
import { changeLines, proposedLines } from "../connections/propose.ts";
import { refusalLine } from "../connections/words.ts";
import { FunctionResult } from "../functions/schema.ts";
import { fieldsOf } from "../json.ts";
import type { OneCall } from "../tasks/one.ts";
import { grantTargetOf } from "./grants.ts";

const ROWS = 10;
const LONGEST = 6000;

/** A line a row, such as "Style: Throw · Net revenue: $60,112". */
function rowLines({ columns, rows, truncated }: QueryResult): string[] {
  const lines = rows
    .slice(0, ROWS)
    .map((row) =>
      columns
        .map((column) => `${columnLabel(column)}: ${formatCell(row[column.name], column)}`)
        .join(" · "),
    );
  const more = rows.length - lines.length;
  if (more > 0) {
    lines.push(`And ${String(more)}${truncated ? " or more" : ""} more rows.`);
  }
  return lines.length === 0 ? ["No rows."] : lines;
}

const valueOf = (value: unknown): string =>
  typeof value === "string" ? value : JSON.stringify(value);

/** What a function changed in other tools, with what each refusal said. */
function appliedWords({ summary, warnings, changes, unsent }: AppliedResult): string[] {
  const made = changes.filter(({ state }) => state === "done").map(({ request }) => request);
  const refused = changes.filter(({ state }) => state === "failed").map(refusalLine);
  return [
    summary ?? "",
    made.length === 0
      ? "Made no changes."
      : `Made ${counted(made.length, "change")}:\n${changeLines(made)}`,
    refused.length === 0
      ? ""
      : `${counted(refused.length, "change")} refused:\n${changeLines(refused)}`,
    unsent === 0
      ? ""
      : `The tool asked Dipper to slow down, so ${counted(unsent, "change")} weren’t sent.`,
    warnings.join("\n"),
  ];
}

function functionWords({ summary, warnings, values, tables, changes }: FunctionResult): string[] {
  const named = Object.entries(values).map(
    ([name, value]) => `${nameInWords(name)}: ${valueOf(value)}`,
  );
  return [
    summary ?? "",
    named.join("\n"),
    ...Object.entries(tables).map(([name, table]) =>
      [nameInWords(name), ...rowLines(table)].join("\n"),
    ),
    changes === undefined || changes.requests.length === 0
      ? ""
      : `It would make ${counted(changes.requests.length, "change")}, and made none:\n${proposedLines(changes)}`,
    warnings.join("\n"),
  ];
}

/** What a command that isn't a question did, with the run it started, if it did. */
function didWords({ command, input }: OneCall, result: unknown): string {
  const action = grantTargetOf(command, input)?.label;
  const run = fieldsOf(fieldsOf(result).get("run"));
  const [id, status] = [run.get("id"), run.get("status")];
  if (typeof id === "string" && typeof status === "string") {
    return `${action ?? command}: started run ${id}, which is ${status}.`;
  }
  return action === undefined ? `${command} ran.` : `Done: ${action}.`;
}

/** An app's summary, and why it isn't newer when it couldn't be written again. */
function summaryWords({ text, updatedAt, problem }: DynamicSummaryResult): string[] {
  if (text === null) {
    return [`The summary has no text yet. ${problem ?? "Nobody has asked for it."}`];
  }
  return problem === undefined
    ? [text]
    : [text, `This is the last one, from ${updatedAt ?? "earlier"}. ${problem}`];
}

export function reportOf(call: OneCall, result: unknown): string {
  const parts = Value.Check(FunctionResult, result)
    ? functionWords(result)
    : Value.Check(AppliedResult, result)
      ? appliedWords(result)
      : Value.Check(DynamicSummaryResult, result)
        ? summaryWords(result)
        : Value.Check(QueryResult, result)
          ? [rowLines(result).join("\n")]
          : [didWords(call, result)];
  const text = parts.filter((part) => part !== "").join("\n\n");
  return text === ""
    ? `${call.command} ran.`
    : text.length > LONGEST
      ? `${text.slice(0, LONGEST)}…`
      : text;
}
