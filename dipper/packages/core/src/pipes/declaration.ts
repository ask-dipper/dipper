// The dbt source a published pipe's tables get (concept/connectors.md#preview-and-publish). dbt
// reads a raw table only where a source declares it, and Dipper Connectors' checks need each of a client's
// own sources to declare its columns, each with a type and a decision on personal data. Publishing
// writes that file from what the pipe's check loaded and the decisions its publisher made, so a
// staging model can read the tables with source('<pipe>', '<table>').
import { declaredText, type PiiDecisions } from "../sources/dbt-source.ts";
import type { CheckedTable } from "../loads/pipe-checks.ts";
import type { PipeDraft } from "./schema.ts";

/**
 * The type a source column declares, for the type dlt found. Dipper Connectors builds an empty copy of the
 * table from it when it checks the client's dbt project offline, so each is a type DuckDB takes.
 */
const TYPES: Readonly<Record<string, string>> = {
  text: "varchar",
  bigint: "bigint",
  double: "double",
  bool: "boolean",
  timestamp: "timestamp with time zone",
  date: "date",
  time: "time",
  decimal: "decimal(38, 9)",
  wei: "decimal(38, 0)",
  binary: "blob",
  json: "json",
};

/** The schema the pipe's load writes, as Dipper Connectors names it. */
const datasetOf = (pipe: string): string => `raw_${pipe}`;

/** The pipe's sources file, as publishing writes it. Throws invalid_input for decisions that don't fit. */
export function sourceText(
  draft: Pick<PipeDraft, "pipe" | "description">,
  tables: readonly CheckedTable[],
  pii: PiiDecisions,
): string {
  const source = {
    name: draft.pipe,
    description: draft.description,
    schema: datasetOf(draft.pipe),
    by: { subject: "check", verb: "loaded" },
    loads: "pipe loads",
    comment: ` The raw tables of the pipe ${draft.pipe}, written by Dipper when the pipe is published.\n A staging model reads one with source('${draft.pipe}', '<table>').`,
  } as const;
  const typed = tables.map(({ name, columns }) => ({
    name,
    columns: Object.fromEntries(
      Object.entries(columns).map(([column, type]) => [column, TYPES[type] ?? "varchar"]),
    ),
  }));
  return declaredText(source, typed, pii);
}
