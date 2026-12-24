// A table's totals row (concept/apps.md#totals): what `totals` holds, what is wrong with it, and
// the row's cells, from Cube's totals and from arithmetic over the table's rows. Browser code
// reads this too, so nothing here reaches a Node module.
import Type, { type Static } from "typebox";
import type { Column, QueryResult } from "../../cube/schema.ts";
import { formatCell, numberFormatOf, type Formats } from "../format.ts";
import { Field, type Grouped } from "./parts.ts";

type Row = QueryResult["rows"][number];

const ARITHMETIC = ["sum", "average", "min", "max"] as const;
type Arithmetic = (typeof ARITHMETIC)[number];

export const Totals = Type.Union(
  [
    Type.Literal(true),
    Type.Record(Field, Type.Enum([...ARITHMETIC, "none"]), { minProperties: 1 }),
  ],
  {
    description:
      "A totals row under the others. true totals every measure as the metric itself, asked of Cube over all rows without the grouping, so an average order value or a distinct count is right, and a top 100's total covers every row. Or name columns to total from the table's own rows, such as { share: sum }, each with sum, average, min, or max, or none to leave it empty: measures left unnamed keep Cube's total. A derived dataset's table has to name columns. Never add a totals row to a dataset's SQL. check's totals holds the row as the page writes it.",
  },
);
export type Totals = Static<typeof Totals>;

/** One cell of the totals row: its value, and where it came from. */
export interface TotalCell {
  /** Null when there is nothing to total, or rows are missing. */
  readonly value: number | null;
  /** `metric` is Cube's total over all rows. The others are arithmetic over the table's rows. */
  readonly how: Arithmetic | "metric";
}

/** What the table reads its totals from: its rows, and Cube's totals when the dataset has them. */
export interface Totalled {
  readonly rows: readonly Row[];
  readonly truncated: boolean;
  readonly totals?: Row | undefined;
}

interface Table extends Formats {
  readonly id: string;
  readonly dataset: string;
  readonly columns?: readonly string[] | undefined;
  readonly totals?: Totals | undefined;
}

/** The measures the table shows that it leaves to Cube to total. */
function leftToCube(table: Table, measures: readonly string[]): string[] {
  const { totals, columns } = table;
  if (totals === undefined) {
    return [];
  }
  const shown = measures.filter((measure) => columns === undefined || columns.includes(measure));
  return totals === true ? shown : shown.filter((measure) => !Object.hasOwn(totals, measure));
}

/** Whether the table needs its Cube dataset's totals, which a filter on a measure rules out. */
export function needsCubeTotals(table: Table, dataset: Grouped): boolean {
  return leftToCube(table, dataset.measures).length > 0 && filteredMeasures(dataset).length === 0;
}

const filteredMeasures = ({ measures, filtered }: Grouped): string[] =>
  measures.filter((measure) => filtered.includes(measure));

/** The columns `totals` names. true names none. */
export const totalledFields = (totals: Totals | undefined): string[] =>
  totals === undefined || totals === true ? [] : Object.keys(totals);

/** What is wrong with the totals of a table over a Cube dataset. */
export function cubeTotalsProblems(table: Table, dataset: Grouped): string[] {
  if (table.totals === undefined) {
    return [];
  }
  if (table.totals === true && leftToCube(table, dataset.measures).length === 0) {
    return [
      `${table.id} sets totals: true, but shows no measure of dataset ${table.dataset} to total. Name columns instead, such as totals: { some_column: sum }.`,
    ];
  }
  const filtered = filteredMeasures(dataset);
  if (leftToCube(table, dataset.measures).length === 0 || filtered.length === 0) {
    return [];
  }
  return [
    `${table.id} can't take its totals from Cube, since dataset ${table.dataset} filters on its measure ${filtered.join(", ")}: without the grouping the filter would test the total, not each row. Name each column to total instead, such as totals: { ${filtered[0] ?? "column"}: sum }.`,
  ];
}

/** What is wrong with the totals of a table over a derived dataset, which has no metrics. */
export function derivedTotalsProblems(table: Table): string[] {
  return table.totals === true
    ? [
        `${table.id} sets totals: true, but dataset ${table.dataset} is derived, so Cube has no totals for it. Name each column to total, such as totals: { share: sum }.`,
      ]
    : [];
}

function arithmetic(how: Arithmetic, name: string, rows: readonly Row[]): number | null {
  let total = how === "min" ? Infinity : how === "max" ? -Infinity : 0;
  let count = 0;
  for (const row of rows) {
    const value = row[name];
    if (typeof value === "number") {
      count += 1;
      total =
        how === "min"
          ? Math.min(total, value)
          : how === "max"
            ? Math.max(total, value)
            : total + value;
    }
  }
  if (count === 0) {
    return null;
  }
  return how === "average" ? total / count : total;
}

function cellOf(totals: Totals, column: Column, data: Totalled): TotalCell | undefined {
  const how = totals === true ? undefined : totals[column.name];
  if (how === "none") {
    return undefined;
  }
  if (how === undefined) {
    const value = data.totals?.[column.name];
    return value === undefined
      ? undefined
      : { value: typeof value === "number" ? value : null, how: "metric" };
  }
  if (column.type !== "number") {
    return undefined;
  }
  // Arithmetic over part of the rows would read as the whole.
  return { value: data.truncated ? null : arithmetic(how, column.name, data.rows), how };
}

/** The totals row's cells, one for each column the table shows. Undefined for an empty cell. */
export function totalCells(
  totals: Totals,
  shown: readonly Column[],
  data: Totalled,
): (TotalCell | undefined)[] {
  return shown.map((column) => cellOf(totals, column, data));
}

const NOTE: Readonly<Record<TotalCell["how"], string>> = {
  metric: "",
  sum: "",
  average: "avg",
  min: "min",
  max: "max",
};

/**
 * A total in the column's format, such as $41,204, and the note that says it isn't a sum, such as
 * avg. No note for a sum, for Cube's total, or for an empty total.
 */
export function totalParts(
  cell: TotalCell,
  column: Column,
  formats: Formats,
): { readonly note: string; readonly text: string } {
  const text = formatCell(cell.value, column, numberFormatOf(formats, column.name));
  return { note: cell.value === null ? "" : NOTE[cell.how], text };
}

/** A total as one line of text, as app.check writes it: $41,204, or avg $1,204. */
export function totalText(cell: TotalCell, column: Column, formats: Formats): string {
  const { note, text } = totalParts(cell, column, formats);
  return note === "" ? text : `${note} ${text}`;
}

/** What a total is, for a person who hovers it. */
export function totalHint(cell: TotalCell, label: string): string {
  if (cell.how === "metric") {
    return `${label} over all rows`;
  }
  const names = { sum: "Sum", average: "Average", min: "Smallest", max: "Largest" } as const;
  return `${names[cell.how]} of the rows' ${label}`;
}

/** The row's label: it says so when Cube's totals cover rows the table doesn't have. */
export function totalsLabel(cells: readonly (TotalCell | undefined)[], partial: boolean): string {
  return partial && cells.some((cell) => cell?.how === "metric") ? "Total, all rows" : "Total";
}
