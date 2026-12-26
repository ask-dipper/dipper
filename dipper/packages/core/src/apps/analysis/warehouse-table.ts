// A warehouse query's rows as a dataset's result. The warehouse says nothing of its columns' types
// by the time Dipper has the rows (warehouse/query.ts), so each column's comes from its values.
import type { Column, QueryResult } from "../../cube/schema.ts";
import { titleFrom } from "../../functions/calculate.ts";

type Cell = QueryResult["rows"][number][string];

/** A date, or a time with no zone. One with a zone stays text, since Dipper's times have none. */
const TIME = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}:\d{2})(?:\.(\d+))?)?$/u;

/** The time as Cube writes one, such as 2026-11-02T00:00:00.000. */
function timeOf(value: string): string {
  const [, date = "", time = "00:00:00", fraction = ""] = TIME.exec(value) ?? [];
  return `${date}T${time}.${fraction.padEnd(3, "0").slice(0, 3)}`;
}

function cellOf(value: unknown): Cell {
  if (value === null || value === undefined) {
    return null;
  }
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean"
    ? value
    : JSON.stringify(value);
}

function typeOf(values: readonly Cell[]): Column["type"] {
  const given = values.filter((value) => value !== null);
  const all = (test: (value: Cell) => boolean) => given.length > 0 && given.every(test);
  if (all((value) => typeof value === "number")) {
    return "number";
  }
  if (all((value) => typeof value === "boolean")) {
    return "boolean";
  }
  return all((value) => typeof value === "string" && TIME.test(value)) ? "time" : "string";
}

function read(value: Cell, type: Column["type"]): Cell {
  if (value === null || type === "number" || type === "boolean") {
    return value;
  }
  return type === "time" ? timeOf(String(value)) : String(value);
}

export function warehouseTable(
  found: readonly Readonly<Record<string, unknown>>[],
): Pick<QueryResult, "columns" | "rows"> {
  const names = [...new Set(found.flatMap((row) => Object.keys(row)))];
  const columns = names.map((name): Column => {
    const type = typeOf(found.map((row) => cellOf(row[name])));
    return { name, title: titleFrom(name), type };
  });
  const rows = found.map((row) =>
    Object.fromEntries(columns.map(({ name, type }) => [name, read(cellOf(row[name]), type)])),
  );
  return { columns, rows };
}
