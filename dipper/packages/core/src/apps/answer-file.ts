// A chat answer as a file (concept/chat.md#answers): its saved rows as CSV, which the page and
// conversation.answer.export both write here so the two never differ, and the file's name.
import type { DatasetResult } from "@dipper/contracts";
import { ANSWER } from "./answer.ts";
import { csvHeader, csvRows } from "./csv.ts";

/** The answer's rows as a CSV, with the period first when it compares two. */
export function answerCsv(result: DatasetResult): string {
  const { columns, current, comparison } = result;
  if (comparison === null) {
    return csvHeader(columns, false) + csvRows(columns, current.rows, undefined);
  }
  return (
    csvHeader(columns, true) +
    csvRows(columns, current.rows, "current") +
    csvRows(columns, comparison.rows, "comparison")
  );
}

/** A file name from the answer's line, such as net-revenue-by-week. */
export function answerFileName(line: string): string {
  const name = line
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-|-$/g, "");
  return name.slice(0, 60) || ANSWER;
}
