// Values the SQL reads as $name. They are bound to the prepared statement with their type, so a
// value is never part of the SQL text and can't change what the SQL does.
import {
  DuckDBDateValue,
  DuckDBTimestampValue,
  type DuckDBPreparedStatement,
} from "@duckdb/node-api";
import { CommandError } from "../errors.ts";
import type { SqlParameter, SqlParameters } from "./sql-parameter.ts";

export type { SqlParameters } from "./sql-parameter.ts";

const DAY_MS = 86_400_000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIMESTAMP = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?$/;

/**
 * Binds each parameter the SQL names. One the SQL names that has no value is an error, as is `?`,
 * which names none. A value the SQL doesn't name is left out.
 */
export function bindParameters(
  statement: DuckDBPreparedStatement,
  parameters: SqlParameters,
): void {
  for (let index = 1; index <= statement.parameterCount; index += 1) {
    const name = statement.parameterName(index);
    const parameter = Object.hasOwn(parameters, name) ? parameters[name] : undefined;
    if (parameter === undefined) {
      throw new CommandError("invalid_input", `The SQL reads $${name}, which has no value.`);
    }
    bind(statement, index, { name, parameter });
  }
}

function bind(
  statement: DuckDBPreparedStatement,
  index: number,
  { name, parameter }: { name: string; parameter: SqlParameter },
): void {
  if (parameter.value === null) {
    statement.bindNull(index);
  } else if (parameter.type === "string") {
    statement.bindVarchar(index, parameter.value);
  } else if (parameter.type === "number") {
    statement.bindDouble(index, parameter.value);
  } else if (parameter.type === "boolean") {
    statement.bindBoolean(index, parameter.value);
  } else if (parameter.type === "date") {
    statement.bindDate(index, new DuckDBDateValue(days(name, parameter.value)));
  } else {
    statement.bindTimestamp(index, new DuckDBTimestampValue(micros(name, parameter.value)));
  }
}

/** Days since 1970-01-01, as DuckDB holds a date. */
function days(name: string, value: string): number {
  const ms = DATE.test(value) ? utc(`${value}T00:00:00`) : undefined;
  if (ms === undefined) {
    throw new CommandError("invalid_input", `$${name} is ${value}, not a date like 2026-11-02.`);
  }
  return ms / DAY_MS;
}

/** Microseconds since 1970-01-01, as DuckDB holds a timestamp, which has no time zone. */
function micros(name: string, value: string): bigint {
  const full = DATE.test(value) ? `${value}T00:00:00` : value.replace(" ", "T");
  const [, whole = "", fraction = ""] = TIMESTAMP.exec(full) ?? [];
  const ms = utc(whole);
  if (ms === undefined) {
    throw new CommandError(
      "invalid_input",
      `$${name} is ${value}, not a time like 2026-11-02T09:30:00.000.`,
    );
  }
  return BigInt(ms) * 1000n + BigInt(fraction.padEnd(6, "0"));
}

/** Milliseconds since 1970 for a time like 2026-11-02T09:30:00, or nothing if there's no such time. */
function utc(whole: string): number | undefined {
  const ms = Date.parse(`${whole}Z`);
  // Parsing rolls February 30 into March, so the time has to read back the same.
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 19) === whole ? ms : undefined;
}
