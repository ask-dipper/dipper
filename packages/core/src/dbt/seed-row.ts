import Type, { type Static } from "typebox";
import { CommandError } from "../errors.ts";
import { ColumnName } from "./draft.ts";
import { findSeedRows, prepareSeedCsv, type PreparedSeed } from "./csv-preview.ts";
import { csvRow, SEED_FILE_CAP } from "./seed-csv.ts";
import type { SeedDraft } from "./seed.ts";

const Fields = Type.Record(ColumnName, Type.String(), {
  minProperties: 1,
  maxProperties: 300,
  additionalProperties: false,
});
const Strict = { additionalProperties: false };
export const RowOp = Type.Union([
  Type.Object({ kind: Type.Literal("update"), match: Fields, values: Fields }, Strict),
  Type.Object(
    {
      kind: Type.Literal("add"),
      identity: Type.Optional(Type.Array(ColumnName, { minItems: 1, uniqueItems: true })),
      values: Fields,
    },
    Strict,
  ),
]);
type Cells = Record<string, string>;
const refuse = (message: string): never => {
  throw new CommandError("invalid_input", message);
};
function known(names: string[], header: readonly string[]) {
  if (!names.length || names.some((name) => !header.includes(name))) {
    refuse("Name one or more columns in the seed header.");
  }
}
function pick(row: Cells, names: string[]) {
  return Object.fromEntries(names.map((name) => [name, row[name] ?? ""]));
}

interface Found {
  readonly offset: number;
  readonly cells: Cells;
}

function locate(table: PreparedSeed, match: Cells, omit?: number) {
  const { count, offset, values } = findSeedRows(table, match, omit);
  const cells = Object.fromEntries(table.summary.header.map((key, i) => [key, values[i] ?? ""]));
  return { count, first: { offset, cells } };
}

function mustSeeIdentity(draft: SeedDraft, names: string[], pii: boolean): void {
  if (!pii && draft.columns.some((column) => column.pii && names.includes(column.name))) {
    throw new CommandError(
      "forbidden",
      "Matching a row by a personal-data column requires personal-data access.",
    );
  }
}
function identify(table: PreparedSeed, match: Cells): Found {
  const { count, first } = locate(table, match);
  if (!count) {
    return refuse("No row matches. Ask whether to add a new row instead.");
  }
  if (count !== 1) {
    return refuse(
      `${String(count)} rows match. Ask for another identifying column before editing.`,
    );
  }
  return first;
}
function identity(draft: SeedDraft, provided?: string[]) {
  const key = draft.key ?? provided;
  if (key === undefined || key.length === 0) {
    return refuse("Ask which columns identify the new row in this seed.");
  }
  return key;
}
/** A bounded, non-personal summary; never return the source table to chat. */
function show(row: Cells, draft: SeedDraft, pii: boolean) {
  return Object.fromEntries(
    Object.entries(row)
      .slice(0, 50)
      .map(([key, value]) => [
        key,
        !pii && draft.columns.find((c) => c.name === key)?.pii === true
          ? "[personal data]"
          : value.slice(0, 200),
      ]),
  );
}
function preventDuplicate(
  table: PreparedSeed,
  after: Cells,
  key: string[],
  current: Found | undefined,
  draft: SeedDraft,
  pii: boolean,
) {
  if (key.some((name) => (after[name] ?? "") === "")) {
    refuse("Supply a nonempty value for every identifying column.");
  }
  const { count, first } = locate(table, pick(after, key), current?.offset);
  if (count) {
    refuse(
      `A row with that identity already exists: ${JSON.stringify(show(first.cells, draft, pii))}. Ask how to proceed.`,
    );
  }
}
export function editSeedRow(
  draft: SeedDraft,
  op: Static<typeof RowOp>,
  pii: boolean,
): { csv: string; before: Cells | undefined; after: Cells } {
  const header = draft.columns.map((c) => c.name);
  const table = prepareSeedCsv(draft.csv, { columns: header, cap: SEED_FILE_CAP });
  const fields = Object.keys(op.values);
  known(fields, header);
  const match = op.kind === "update" ? op.match : undefined;
  if (match) {
    known(Object.keys(match), header);
    mustSeeIdentity(draft, Object.keys(match), pii);
  }
  const current = match ? identify(table, match) : undefined;
  const after = { ...current?.cells, ...op.values };
  if (!current && fields.length !== header.length) {
    refuse("Supply every column for the new row.");
  }
  const key = op.kind === "add" ? identity(draft, op.identity) : draft.key;
  if (key) {
    known(key, header);
    mustSeeIdentity(draft, key, pii);
    preventDuplicate(table, after, key, current, draft, pii);
  }
  const before = current && show(pick(current.cells, fields), draft, pii);
  const csv = writeRow(table, current, after);
  return { csv, before, after: show(pick(after, fields), draft, pii) };
}

function writeRow(table: PreparedSeed, current: Found | undefined, after: Cells) {
  const line = (row: Cells) =>
    `${csvRow(table.summary.header.map((column) => row[column] ?? ""))}\n`;
  const { text } = table;
  const start = current?.offset ?? text.length;
  const end = current ? start + line(current.cells).length : start;
  const csv = text.slice(0, start) + line(after) + text.slice(end);
  if (Buffer.byteLength(csv) > SEED_FILE_CAP) {
    refuse("The edited seed exceeds the seed file size limit.");
  }
  return csv;
}
