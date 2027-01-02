// Columns a caller declares before the rows exist: what an AI model fills in (ai.ask), and the
// table a skill closes with (concept/skills.md#output). Every value is checked against them.
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import type { QueryResult } from "../cube/schema.ts";
import { Day } from "../dates/calendar.ts";
import { strict } from "../strict.ts";

/** The longest text a model writes in one cell. */
export const CELL_TEXT = 120;

export const OutputColumn = Type.Object(
  {
    name: Type.String({ pattern: "^[a-z][a-z0-9_]{0,63}$" }),
    type: Type.Enum(["string", "number", "time", "boolean"]),
    about: Type.String({
      minLength: 1,
      maxLength: 200,
      description: "What the column holds, in a line.",
    }),
    choices: Type.Optional(
      Type.Array(Type.String({ minLength: 1, maxLength: CELL_TEXT }), {
        minItems: 2,
        maxItems: 50,
        uniqueItems: true,
        description: "The only values a string column may hold.",
      }),
    ),
    optional: Type.Optional(
      Type.Literal(true, { description: "The column may be empty in some rows." }),
    ),
  },
  strict,
);
export type OutputColumn = Static<typeof OutputColumn>;

export const OutputColumns = Type.Array(OutputColumn, { minItems: 1, maxItems: 12 });

type Row = QueryResult["rows"][number];
type Kind = OutputColumn["type"];

const FITS: Readonly<Record<Kind, (value: unknown) => boolean>> = {
  string: (value) => typeof value === "string" && value.trim() !== "",
  number: (value) => typeof value === "number" && Number.isFinite(value),
  boolean: (value) => typeof value === "boolean",
  // Parsing alone rolls February 30 into March.
  time: (value) =>
    typeof value === "string" &&
    Value.Check(Day, value.slice(0, 10)) &&
    /^.{10}($|[T ])/.test(value) &&
    Number.isFinite(Date.parse(value)),
};
const NEEDS: Readonly<Record<Kind, string>> = {
  string: "text",
  number: "a number",
  boolean: "true or false",
  time: "a date, such as 2026-11-30",
};

/** What is wrong with the columns themselves, which their schema can't show. */
export function wrongColumns(columns: readonly OutputColumn[]): string[] {
  const names = columns.map(({ name }) => name);
  const repeated = new Set(names.filter((name, at) => names.indexOf(name) !== at));
  return [
    ...[...repeated].map((name) => `More than one column is named ${name}.`),
    ...columns.flatMap(({ name, type, choices }) =>
      choices !== undefined && type !== "string"
        ? [`${name} has choices, so its type must be string.`]
        : [],
    ),
  ];
}

function wrongCell(row: Row, column: OutputColumn): string | undefined {
  const { name, type, choices, optional } = column;
  const value = row[name];
  if (value === undefined || value === null) {
    return optional === true ? undefined : `${name} is missing`;
  }
  if (choices !== undefined) {
    return choices.some((choice) => choice === value)
      ? undefined
      : `${name} must be one of ${choices.join(", ")}`;
  }
  return FITS[type](value) ? undefined : `${name} must be ${NEEDS[type]}`;
}

/** The first few things wrong with the rows, naming the row, counted from 1, and the column. */
export function wrongRows(columns: readonly OutputColumn[], rows: readonly Row[]): string[] {
  const wrong = rows.flatMap((row, at) =>
    columns.flatMap((column) => {
      const why = wrongCell(row, column);
      return why === undefined ? [] : [`In row ${String(at + 1)}, ${why}.`];
    }),
  );
  return wrong.slice(0, 5);
}
