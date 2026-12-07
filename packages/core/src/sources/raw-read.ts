// How Dipper reads a load's raw tables itself (concept/connectors.md#looking-at-raw-tables): through
// Cube, with Cube's own read-only login, from a draft the live model never holds. Dipper still
// holds no warehouse login. The draft is one cube that only the request signed with its id can
// query: over the warehouse's own list of columns, or over a few rows of one table.
import Type, { type TInteger, type TOptional } from "typebox";
import { Document } from "yaml";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import type { CubeConnection } from "../cube/client.ts";
import type { QueryResult } from "../cube/schema.ts";
import { withCubeDraft, type DraftFile } from "../model/cube-draft.ts";
import { loadAsEveryGroup } from "../model/publish.ts";
import { quotedName as quoted, textLiteral } from "../warehouse/sql-text.ts";
import { LONGEST_TEXT } from "./raw-result.ts";

/** The draft cube's name, which no client's model uses. */
export const RAW_LOOK_CUBE = "dipper_raw_look";
const CUBE = RAW_LOOK_CUBE;
const FILE = `model/cubes/${CUBE}.yml`;

/** A dataset's name as SQL takes it with no quotes, so it is safe inside the cube's SQL. */
const DATASET = /^[A-Za-z_][A-Za-z0-9_$]*$/u;

/** The most rows of one table a look reads. */
export const MOST_ROWS = 50;

/**
 * The most of one value a look gives when nobody says: longer text is cut, and says so with an
 * ellipsis. A look can ask for up to LONGEST_TEXT instead.
 */
export const MOST_TEXT = 200;

/** A command's `characters`: the most of each value it gives, up to LONGEST_TEXT. */
export const charactersAsked = (more = ""): TOptional<TInteger> =>
  Type.Optional(
    Type.Integer({
      minimum: 1,
      maximum: LONGEST_TEXT,
      description: `The most characters of each value, 1 to ${LONGEST_TEXT.toLocaleString("en-US")}. Longer text is cut, with an ellipsis. Left out, ${String(MOST_TEXT)}.${more}`,
    }),
  );

/** One raw table as the warehouse lists it. */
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

function fileOf(sql: string, dimensions: readonly Readonly<Record<string, string>>[]): DraftFile {
  const doc = new Document({ cubes: [{ name: CUBE, sql, dimensions }] });
  return { file: FILE, text: doc.toString({ lineWidth: 0 }) };
}

/** Which of the warehouse's tables to list the columns of: a dataset's, or those by one name. */
export type Listing =
  { readonly dataset: string } | { readonly table: string; readonly catalog?: string | undefined };

/** The draft cube over every column of a dataset's tables, or of the tables by one name. */
export function columnsCube(listing: Listing): DraftFile {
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
  return fileOf(
    `select ${names} from ${prefix}information_schema.columns where lower(${column}) = '${name.toLowerCase()}'`,
    LISTED.map(([each, type]) => ({ name: each, sql: each, type })),
  );
}

/** Cube reads braces in a cube's SQL as its own, so a column named with one can't be read. */
const readable = (column: string): boolean => !/[{}]/u.test(column);

/** The columns a look can read, each with the name its dimension has in the draft. */
function dimensionsOf(table: FoundTable): { column: string; member: string }[] {
  return Object.keys(table.columns)
    .filter(readable)
    .map((column, index) => ({ column, member: `c${String(index)}` }));
}

/**
 * A column read as text in the warehouse, up to one character past the most, so a value that was
 * cut can be told from one that fits.
 */
export const textUpTo = (column: string, longest: number): string =>
  `left(cast(${quoted(column)} as varchar), ${String(longest + 1)})`;

/**
 * The draft cube over a few rows of one table. Every value is read as text, so a row shows what
 * the warehouse stores whatever its type, and Cube shifts no time into the client's time zone.
 * Long text is cut in the warehouse at `longest` characters, so a look never carries more of a
 * document than it asked for.
 */
export function rowsCube(table: FoundTable, rows: number, longest = MOST_TEXT): DraftFile {
  const from = [table.catalog, table.schema, table.name].map(quoted).join(".");
  return fileOf(
    `select * from ${from} limit ${String(rows)}`,
    dimensionsOf(table).map(({ column, member }) => ({
      name: member,
      sql: textUpTo(column, longest),
      type: "string",
    })),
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

/** Runs a read-only query against a temporary draft cube file, returning its rows. */
export async function runRawLook(
  context: Context,
  sql: string,
  dimensions: readonly Readonly<Record<string, string>>[],
  limit: number,
): Promise<QueryResult> {
  return withCubeDraft(context, fileOf(sql, dimensions), async (cube) =>
    read(context, cube, {
      dimensions: dimensions.map(({ name }) => `${CUBE}.${name ?? ""}`),
      limit,
    }),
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

// The live model schemas Pipelines' dbt_model_drop checks, not scratch or raw datasets.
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
  const database = context.warehouse?.database;
  const catalog = database === undefined ? "" : `${quoted(database)}.`;
  const sql = `select distinct lower(table_name) as table_name from ${catalog}information_schema.tables where lower(table_schema) in (${literals(MODEL_SCHEMAS)}) and lower(table_name) in (${literals(candidates)})`;
  const member = `${CUBE}.table_name`;
  const found = await withCubeDraft(
    context,
    fileOf(sql, [{ name: "table_name", sql: "table_name", type: "string" }]),
    async (cube) => read(context, cube, { dimensions: [member] }),
  );
  const names = new Set(found.rows.map((row) => text(row[member])));
  return candidates.filter((name) => names.has(name));
}

/** A value as a look gives it: text past the most is cut to it, with an ellipsis. */
export const cut = (value: unknown, longest: number): unknown =>
  typeof value === "string" && value.length > longest ? `${value.slice(0, longest)}…` : value;

/** How much of a table a look reads: how many rows, and the most characters of each value. */
export interface RowsAsked {
  readonly rows: number;
  readonly longest?: number | undefined;
}

/** Up to `rows` of the table's rows, by column name, each value as text or null. */
export async function readRawRows(
  context: Context,
  table: FoundTable,
  { rows, longest = MOST_TEXT }: RowsAsked,
): Promise<Record<string, unknown>[]> {
  const dimensions = dimensionsOf(table);
  if (dimensions.length === 0) {
    return [];
  }
  const found = await withCubeDraft(context, rowsCube(table, rows, longest), async (cube) =>
    read(context, cube, {
      dimensions: dimensions.map(({ member }) => `${CUBE}.${member}`),
      limit: rows,
    }),
  );
  return found.rows.map((row) =>
    Object.fromEntries(
      dimensions.map(({ column, member }) => [
        column,
        cut(row[`${CUBE}.${member}`] ?? null, longest),
      ]),
    ),
  );
}
