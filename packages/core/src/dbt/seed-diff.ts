// What changing a published dbt seed changes (concept/data-stack.md#seeds): the rows its new table
// adds, removes, and changes, and the columns it adds, removes, retypes, or flags differently as
// personal data. A seed changes only by replacing its whole table, so this is all a person reads
// of the change before publishing it.
import { compareMatchingCsv, type PreparedSeed } from "./csv-preview.ts";
import { parseCsv, summaryOf, type Summary, type Table } from "./seed-csv.ts";
import type { SeedColumn } from "./seed.ts";
import type { DescribedColumn } from "./seed-files.ts";

/** How many rows a change adds, removes, and changes. */
export interface RowChanges {
  readonly added: number;
  readonly removed: number;
  readonly changed: number;
  /** True when rows were matched by the key, so a row whose values changed counts as changed. */
  readonly byKey: boolean;
}

/** A column whose type or pii decision a change sets differently. */
interface ColumnChange<T> {
  readonly name: string;
  readonly before?: T;
  readonly after: T;
}

/** What a change does to the seed's columns. */
export interface ColumnChanges {
  readonly added: string[];
  readonly removed: string[];
  readonly retyped: ColumnChange<string>[];
  readonly pii: ColumnChange<boolean>[];
}

/** Each row as text of its values in the columns given, in their order, empty where it has none. */
function project(table: Table, columns: readonly string[]): string[] {
  const at = columns.map((name) => table.header.indexOf(name));
  return table.rows.map((row) => JSON.stringify(at.map((index) => row[index] ?? "")));
}

/** Rows compared whole, as many of each as either table holds: none counts as changed. */
function wholeRows(before: readonly string[], after: readonly string[]): RowChanges {
  const left = new Map<string, number>();
  for (const row of before) {
    left.set(row, (left.get(row) ?? 0) + 1);
  }
  let added = 0;
  for (const row of after) {
    const count = left.get(row) ?? 0;
    if (count === 0) {
      added += 1;
    } else {
      left.set(row, count - 1);
    }
  }
  const removed = [...left.values()].reduce((sum, count) => sum + count, 0);
  return { added, removed, changed: 0, byKey: false };
}

/** Rows matched by their key: a key only after is added, only before removed, in both changed when its values differ. */
function keyedRows(
  before: { readonly keys: string[]; readonly rows: string[] },
  after: { readonly keys: string[]; readonly rows: string[] },
): RowChanges {
  const old = new Map(before.keys.map((key, at) => [key, before.rows[at]]));
  const now = new Set(after.keys);
  let added = 0;
  let changed = 0;
  after.keys.forEach((key, at) => {
    if (!old.has(key)) {
      added += 1;
    } else if (old.get(key) !== after.rows[at]) {
      changed += 1;
    }
  });
  const removed = [...old.keys()].filter((key) => !now.has(key)).length;
  return { added, removed, changed, byKey: true };
}

/**
 * The rows the new table adds, removes, and changes, compared on the columns both tables have. By
 * the key, where both tables have its columns, or else row by row, so none counts as changed.
 */
function rowChanges(before: Table, after: Table, key?: readonly string[]): RowChanges {
  const shared = after.header.filter((name) => before.header.includes(name));
  const rows = { before: project(before, shared), after: project(after, shared) };
  if (key === undefined || key.some((name) => !shared.includes(name))) {
    return wholeRows(rows.before, rows.after);
  }
  return keyedRows(
    { keys: project(before, key), rows: rows.before },
    { keys: project(after, key), rows: rows.after },
  );
}

function readTable(text: string): Table {
  const [header = [], ...rows] = parseCsv(text);
  return { header, rows };
}

/** A comparison needs every record. Drafting and publishing only need the sample. */
export async function compareCsv(
  source: string,
  after: PreparedSeed,
  key?: readonly string[],
): Promise<{ before: Summary; rows: RowChanges }> {
  const native = await compareMatchingCsv(source, after, key);
  if (native) {
    const { before, added, removed, changed } = native;
    return { before, rows: { added, removed, changed, byKey: key !== undefined } };
  }
  const before = readTable(source);
  return {
    before: summaryOf(before),
    rows: rowChanges(before, after.parsed ?? readTable(after.text), key),
  };
}

/**
 * The columns the new table adds and removes, by the header of each, and the columns both have
 * whose type or pii decision the draft sets differently from the published seed's YAML.
 */
export function columnChanges(
  before: { readonly header: readonly string[]; readonly columns: readonly DescribedColumn[] },
  after: readonly SeedColumn[],
): ColumnChanges {
  const names = after.map(({ name }) => name);
  const described = new Map(before.columns.map((column) => [column.name, column]));
  const kept = after.filter(({ name }) => before.header.includes(name));
  return {
    added: names.filter((name) => !before.header.includes(name)),
    removed: before.header.filter((name) => !names.includes(name)),
    retyped: kept.flatMap(({ name, type }) => {
      const was = described.get(name)?.type;
      return was === type
        ? []
        : [{ name, ...(was === undefined ? {} : { before: was }), after: type }];
    }),
    pii: kept.flatMap(({ name, pii }) => {
      const was = described.get(name)?.pii;
      return was === pii
        ? []
        : [{ name, ...(was === undefined ? {} : { before: was }), after: pii }];
    }),
  };
}
