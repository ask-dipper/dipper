// A parameter with no value keeps its type. DuckDB binds every null without one, so SQL written
// for a date, such as date_trunc('month', $end), would fail only when the date has no value.
// Each such $name in the SQL becomes CAST($name AS its type). The value is still bound, never
// written into the SQL.
import { pieceAt } from "@dipper/contracts";

const CASTS = {
  string: "VARCHAR",
  number: "DOUBLE",
  boolean: "BOOLEAN",
  date: "DATE",
  timestamp: "TIMESTAMP",
};

type Typed = Readonly<
  Record<string, { readonly type: keyof typeof CASTS; readonly value: unknown }>
>;

/** The SQL with each parameter that has no value cast to its type, wherever the SQL reads it. */
export function typedNulls(sql: string, parameters: Typed): string {
  // DuckDB ignores case in a parameter's name.
  const casts = new Map(
    Object.entries(parameters)
      .filter(([, parameter]) => parameter.value === null)
      .map(([name, parameter]) => [name.toLowerCase(), CASTS[parameter.type]]),
  );
  if (casts.size === 0) {
    return sql;
  }
  let out = "";
  let at = 0;
  while (at < sql.length) {
    const { end, parameter } = pieceAt(sql, at);
    const cast = parameter === undefined ? undefined : casts.get(parameter.toLowerCase());
    const text = sql.slice(at, end);
    out += cast === undefined ? text : `CAST(${text} AS ${cast})`;
    at = end;
  }
  return out;
}
