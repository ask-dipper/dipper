// Warehouse table discovery and samples for sources, marts, cube joins and dbt cleanup.
// Cube reads through a temporary draft with its own read-only login. Only a request signed
// with the draft's id can query it.
import { Document } from "yaml";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import type { CubeConnection } from "../cube/client.ts";
import type { QueryResult } from "../cube/schema.ts";
import { withCubeDraft, type DraftFile } from "../model/cube-draft.ts";
import { loadAsEveryGroup } from "../model/publish.ts";
import { quotedDatabase } from "./settings.ts";
import { quotedName as quoted, textLiteral } from "./sql-text.ts";
import { MOST_TEXT } from "./sample-rows.ts";

/** The draft cube's name, which no client's model uses. */
const CUBE = "dipper_raw_look";

/** A dataset's name as SQL takes it with no quotes, so it is safe inside the cube's SQL. */
const DATASET = /^[A-Za-z_][A-Za-z0-9_$]*$/u;

/** One table as the warehouse lists it. */
export interface FoundTable {
  /** The database or lake the table is in, as the warehouse names it. */
  readonly catalog: string;
  readonly schema: string;
  readonly name: string;
  /** Each column and its type, in the table's order. */
  readonly columns: Readonly<Record<string, string>>;
}

/** What the warehouse's list of columns says of each one. */
const LISTED = [
  ["table_catalog", "string"],
  ["table_schema", "string"],
  ["table_name", "string"],
  ["column_name", "string"],
  ["data_type", "string"],
  ["ordinal_position", "number"],
] as const;

/** A draft of one cube over the SQL, which the live model never holds. */
export function probeCube(
  name: string,
  sql: string,
  dimensions: readonly Readonly<Record<string, string>>[],
): DraftFile {
  const doc = new Document({ cubes: [{ name, sql, dimensions }] });
  return { file: `model/cubes/${name}.yml`, text: doc.toString({ lineWidth: 0 }) };
}

/** Which of the warehouse's tables to list the columns of: a dataset's, or those by one name. */
type Listing =
  { readonly dataset: string } | { readonly table: string; readonly catalog?: string | undefined };

/** The draft cube over every column of a dataset's tables, or of the tables by one name. */
function columnsCube(listing: Listing): DraftFile {
  const [column, name] =
    "dataset" in listing ? ["table_schema", listing.dataset] : ["table_name", listing.table];
  if (!DATASET.test(name)) {
    throw new CommandError(
      "invalid_input",
      `Dipper can't look at ${name}: a dataset's or a table's name holds only letters, digits, _ and $.`,
    );
  }
  const names = LISTED.map(([each]) => each).join(", ");
  const prefix =
    "table" in listing && listing.catalog !== undefined ? `${quoted(listing.catalog)}.` : "";
  return probeCube(
    CUBE,
    `select ${names} from ${prefix}information_schema.columns where lower(${column}) = '${name.toLowerCase()}'`,
    LISTED.map(([each, type]) => ({ name: each, sql: each, type })),
  );
}

const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** The tables of a list of columns, by name, each with its columns in the table's order. */
function tablesOf(listed: readonly Readonly<Record<string, unknown>>[]): FoundTable[] {
  const at = (row: Readonly<Record<string, unknown>>, name: string): unknown =>
    row[`${CUBE}.${name}`];
  const inOrder = listed.toSorted(
    (a, b) => Number(at(a, "ordinal_position")) - Number(at(b, "ordinal_position")),
  );
  const tables = new Map<string, FoundTable & { columns: Record<string, string> }>();
  for (const row of inOrder) {
    const [catalog, schema, name] = ["table_catalog", "table_schema", "table_name"].map((part) =>
      text(at(row, part)),
    );
    const key = JSON.stringify([catalog, schema, name]);
    const table = tables.get(key) ?? {
      catalog: catalog ?? "",
      schema: schema ?? "",
      name: name ?? "",
      columns: {},
    };
    table.columns[text(at(row, "column_name"))] = text(at(row, "data_type"));
    tables.set(key, table);
  }
  return [...tables.values()].toSorted((a, b) => a.name.localeCompare(b.name));
}

/** The draft cube's rows by these dimensions, read as Dipper itself: no person's groups narrow it. */
async function read(
  context: Context,
  cube: CubeConnection,
  query: { readonly dimensions: string[]; readonly limit?: number },
): Promise<QueryResult> {
  return loadAsEveryGroup(
    context,
    cube,
    query,
    (message) => `Cube couldn't read the warehouse's tables. ${message}`,
  );
}

/** The tables listed, each with its columns, as the warehouse has them now. */
async function readTables(context: Context, listing: Listing): Promise<FoundTable[]> {
  const found = await withCubeDraft(context, columnsCube(listing), async (cube) =>
    read(context, cube, { dimensions: LISTED.map(([name]) => `${CUBE}.${name}`) }),
  );
  return tablesOf(found.rows);
}

/** Every table of the dataset with its columns, as the warehouse has them now. */
export async function readRawTables(context: Context, dataset: string): Promise<FoundTable[]> {
  return readTables(context, { dataset });
}

/** Every table or view by this name, whichever dataset it is in. */
export async function readTablesNamed(
  context: Context,
  table: string,
  catalog?: string,
): Promise<FoundTable[]> {
  return readTables(context, { table, catalog });
}

// The live model schemas Dipper Connectors' dbt_model_drop checks, not scratch or raw datasets.
const MODEL_SCHEMAS = ["local", "ci", "development", "production"].flatMap((environment) =>
  ["staging", "intermediate", "marts", "seeds", "snapshots"].map(
    (layer) => `${environment}_${layer}`,
  ),
);

/** Which of these dbt models still have a relation. Only the warehouse's catalog is read. */
export async function existingDbtModels(
  context: Context,
  candidates: readonly string[],
): Promise<string[]> {
  if (candidates.length === 0) {
    return [];
  }
  const literals = (names: readonly string[]) => names.map(textLiteral).join(", ");
  const { kind = "", database } = context.warehouse ?? {};
  const catalog = database === undefined ? "" : `${quotedDatabase(kind, database)}.`;
  const sql = `select distinct lower(table_name) as table_name from ${catalog}information_schema.tables where lower(table_schema) in (${literals(MODEL_SCHEMAS)}) and lower(table_name) in (${literals(candidates)})`;
  const member = `${CUBE}.table_name`;
  const found = await withCubeDraft(
    context,
    probeCube(CUBE, sql, [{ name: "table_name", sql: "table_name", type: "string" }]),
    async (cube) => read(context, cube, { dimensions: [member] }),
  );
  const names = new Set(found.rows.map((row) => text(row[member])));
  return candidates.filter((name) => names.has(name));
}

/** Cube treats braces in column names as references in a cube's SQL. */
export const readableColumn = (name: string): boolean => !/[{}]/u.test(name);

interface Column {
  readonly name: string;
  readonly type: string;
}

export function readableColumns(table: FoundTable): Column[] {
  return Object.entries(table.columns)
    .filter(([name]) => readableColumn(name))
    .map(([name, type]) => ({ name, type }));
}

export const quotedTable = (table: FoundTable): string =>
  [table.catalog, table.schema, table.name].map(quoted).join(".");

export interface RowsAsked {
  readonly rows: number;
  readonly longest?: number | undefined;
}

/** SQL for a table sample, with the selected columns in order and any group count. */
export interface SampleQuery extends RowsAsked {
  readonly sql: string;
  readonly selected: readonly Column[];
  readonly countAlias?: string | undefined;
}

/** Apply the same limit to the warehouse SELECT and the Cube request. */
export function sampleQuery(
  select: string,
  selected: readonly Column[],
  { rows, longest }: RowsAsked,
  countAlias?: string,
): SampleQuery {
  return { sql: `${select} limit ${String(rows)}`, selected, countAlias, rows, longest };
}

/** A raw table preview includes every column Cube can read. */
function rawSample(table: FoundTable, asked: RowsAsked): SampleQuery {
  return sampleQuery(`select * from ${quotedTable(table)}`, readableColumns(table), asked);
}

const cut = (value: unknown, longest: number): unknown =>
  typeof value === "string" && value.length > longest ? `${value.slice(0, longest)}…` : value;

/**
 * Build the draft and its row reader together. Read one extra character to distinguish
 * a cut value from an exact fit. Text keeps dates and large identifiers unchanged.
 */
function rowsCube({ sql, selected, countAlias, longest = MOST_TEXT }: SampleQuery): {
  draft: DraftFile;
  dimensions: string[];
  columns: Record<string, string>;
  mapRow: (row: Readonly<Record<string, unknown>>) => Record<string, unknown>;
} {
  const mapped = selected.map(({ name }, index) => ({ column: name, member: `c${String(index)}` }));
  const dimensions = mapped.map(({ column, member }) => ({
    name: member,
    sql: `left(cast(${quoted(column)} as varchar), ${String(longest + 1)})`,
    type: "string",
  }));
  const columns: Record<string, string> = Object.fromEntries(
    selected.map(({ name, type }) => [name, type]),
  );
  if (countAlias !== undefined) {
    dimensions.push({ name: "row_count", sql: quoted(countAlias), type: "number" });
    columns["count"] = "BIGINT";
  }

  function mapRow(row: Readonly<Record<string, unknown>>): Record<string, unknown> {
    const values: Record<string, unknown> = Object.fromEntries(
      mapped.map(({ column, member }) => [column, cut(row[`${CUBE}.${member}`] ?? null, longest)]),
    );
    if (countAlias !== undefined) {
      const count = row[`${CUBE}.row_count`];
      values["count"] = count === undefined || count === null ? null : Number(count);
    }
    return values;
  }

  return {
    draft: probeCube(CUBE, sql, dimensions),
    dimensions: dimensions.map(({ name }) => `${CUBE}.${name}`),
    columns,
    mapRow,
  };
}

/** Run a sample only when it has readable columns. */
export async function readSample(
  context: Context,
  query: SampleQuery,
): Promise<{
  columns: Record<string, string>;
  rows: Record<string, unknown>[];
}> {
  const { draft, dimensions, columns, mapRow } = rowsCube(query);
  if (dimensions.length === 0) {
    return { columns, rows: [] };
  }
  const found = await withCubeDraft(context, draft, async (cube) =>
    read(context, cube, { dimensions, limit: query.rows }),
  );
  return { columns, rows: found.rows.map(mapRow) };
}

/** The raw table keeps its full column list, even when Cube can sample only some columns. */
export async function readRawRows(
  context: Context,
  table: FoundTable,
  asked: RowsAsked,
): Promise<Record<string, unknown>[]> {
  return (await readSample(context, rawSample(table, asked))).rows;
}
