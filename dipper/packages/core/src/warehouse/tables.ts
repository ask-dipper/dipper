// Warehouse table discovery and samples for sources, marts, cube joins and dbt cleanup.
// Cube reads through a temporary draft with its own read-only login. Only a request signed
// with the draft's id can query it.
import { Document } from "yaml";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import type { CubeConnection } from "../cube/client.ts";
import type { QueryResult } from "../cube/schema.ts";
import { withStandaloneCube, type DraftFile } from "../model/cube-draft.ts";
import { loadAsEveryGroup } from "../model/publish.ts";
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
  const found = await withStandaloneCube(context, columnsCube(listing), async (cube) =>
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

/** A dataset a dbt check built a draft in, which holds models by the same names as the real ones. */
const SCRATCH = /_check_/iu;

/** The tables outside the datasets dbt checks build in. */
export function withoutScratch(found: readonly FoundTable[]): FoundTable[] {
  return found.filter(({ schema }) => !SCRATCH.test(schema));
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
  const database = context.cube.database;
  const catalog = database === undefined ? "" : `${quoted(database)}.`;
  const sql = `select distinct lower(table_name) as table_name from ${catalog}information_schema.tables where lower(table_schema) in (${literals(MODEL_SCHEMAS)}) and lower(table_name) in (${literals(candidates)})`;
  const member = `${CUBE}.table_name`;
  const found = await withStandaloneCube(
    context,
    probeCube(CUBE, sql, [{ name: "table_name", sql: "table_name", type: "string" }]),
    async (cube) => read(context, cube, { dimensions: [member] }),
  );
  const names = new Set(found.rows.map((row) => text(row[member])));
  return candidates.filter((name) => names.has(name));
}

/** How many of a table's rows to read, and the most characters of each value. */
interface RowsAsked {
  readonly rows: number;
  readonly longest?: number | undefined;
}

const cut = (value: unknown, longest: number): unknown =>
  typeof value === "string" && value.length > longest ? `${value.slice(0, longest)}…` : value;

/**
 * A table's first rows, with the columns they have. Cube treats braces in a column's name as
 * references in a cube's SQL, so it can't read such a column. Text keeps dates and large identifiers
 * unchanged, and one extra character tells a cut value from an exact fit.
 */
export async function readRows(
  context: Context,
  table: FoundTable,
  { rows, longest = MOST_TEXT }: RowsAsked,
): Promise<{ columns: Record<string, string>; rows: Record<string, unknown>[] }> {
  const readable = Object.entries(table.columns).filter(([name]) => !/[{}]/u.test(name));
  const columns = Object.fromEntries(readable);
  if (readable.length === 0) {
    return { columns, rows: [] };
  }
  const members = readable.map(([column], index) => ({ column, name: `c${String(index)}` }));
  const from = [table.catalog, table.schema, table.name].map(quoted).join(".");
  const draft = probeCube(
    CUBE,
    // The same limit as the request's, so the warehouse stops early too.
    `select * from ${from} limit ${String(rows)}`,
    members.map(({ column, name }) => ({
      name,
      sql: `left(cast(${quoted(column)} as varchar), ${String(longest + 1)})`,
      type: "string",
    })),
  );
  const found = await withStandaloneCube(context, draft, async (cube) =>
    read(context, cube, { dimensions: members.map(({ name }) => `${CUBE}.${name}`), limit: rows }),
  );
  return {
    columns,
    rows: found.rows.map((row) =>
      Object.fromEntries(
        members.map(({ column, name }) => [column, cut(row[`${CUBE}.${name}`] ?? null, longest)]),
      ),
    ),
  };
}
