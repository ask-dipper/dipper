// What a task gave, in words, for its person's Inbox and a run's page. It says what a function
// answered and shows the first rows of a table. Browser code imports this module.
import { formatCell } from "@dipper/contracts";
import { Value } from "typebox/value";
import { QueryResult } from "../cube/schema.ts";
import { FunctionResult } from "../functions/schema.ts";
import { isRecord } from "../json.ts";

const ROWS = 10;
const LONGEST = 6000;

const titled = (name: string): string =>
  name.charAt(0).toUpperCase() + name.slice(1).replaceAll("_", " ");

/** A line a row, such as "Style: Throw · Net revenue: $60,112". */
function rowLines({ columns, rows, truncated }: QueryResult): string[] {
  const lines = rows
    .slice(0, ROWS)
    .map((row) =>
      columns
        .map((column) => `${column.title}: ${formatCell(row[column.name], column)}`)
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

function functionWords({ summary, warnings, values, tables }: FunctionResult): string[] {
  const named = Object.entries(values).map(([name, value]) => `${titled(name)}: ${valueOf(value)}`);
  return [
    summary ?? "",
    named.join("\n"),
    ...Object.entries(tables).map(([name, table]) => [titled(name), ...rowLines(table)].join("\n")),
    warnings.join("\n"),
  ];
}

/** A result's data in words, or undefined when it isn't a kind that holds any. */
export function dataWords(result: unknown): string[] | undefined {
  if (Value.Check(FunctionResult, result)) {
    return functionWords(result);
  }
  return Value.Check(QueryResult, result) ? [rowLines(result).join("\n")] : undefined;
}

export function whole(parts: readonly string[], otherwise: string): string {
  const text = parts.filter((part) => part !== "").join("\n\n");
  if (text === "") {
    return otherwise;
  }
  return text.length > LONGEST ? `${text.slice(0, LONGEST)}…` : text;
}

/** What a workflow gave: one value, or several by name. */
export function workflowWords(title: string, output: unknown): string {
  const ran = `${title} is done.`;
  if (output === null) {
    return ran;
  }
  const one = dataWords(output);
  if (one !== undefined || !isRecord(output)) {
    return whole(one ?? [valueOf(output)], ran);
  }
  const named = Object.entries(output).map(([name, value]) => {
    const data = dataWords(value);
    return data === undefined
      ? `${titled(name)}: ${valueOf(value)}`
      : [titled(name), ...data.filter((part) => part !== "")].join("\n");
  });
  return whole(named, ran);
}
