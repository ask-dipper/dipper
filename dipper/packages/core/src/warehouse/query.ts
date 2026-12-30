// How Dipper runs a developer's query of the warehouse (concept/data-stack.md#querying-the-warehouse):
// through Cube, with Cube's own read-only login, from a draft the live model never holds, as a
// look at raw tables does (tables.ts). Cube must know a cube's columns before it runs
// it, and a query's are the developer's, so the draft packs each row into one JSON text, numbered
// in the query's order, and Dipper unpacks it here.
import Type from "typebox";
import { Value } from "typebox/value";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { withStandaloneCube } from "../model/cube-draft.ts";
import { loadAsEveryGroup } from "../model/publish.ts";
import { MOST_TEXT } from "./sample-rows.ts";
import { checkSelect } from "./select.ts";
import { dbtSqlOf } from "../warehouse-settings.ts";
import { snowflakeSelect } from "./snowflake-select.ts";
import { probeCube } from "./tables.ts";

/** The draft cube's name, which no client's model uses. */
const CUBE = "dipper_warehouse_query";

/** The most rows a query returns. */
export const MOST_ROWS = 200;

/** What a query returns: its rows in its order, and whether it had more. */
export interface Queried {
  readonly rows: Record<string, unknown>[];
  readonly truncated: boolean;
}

/**
 * The draft cube over a checked SELECT (warehouse/select.ts): one more row than the most, so a
 * query that had more says so, each as its number and its JSON.
 */
export async function checkedSql(context: Context, input: string, most: number): Promise<string> {
  const kind = context.warehouse?.kind ?? context.cube.warehouse ?? "duckdb";
  if (context.cube.warehouse !== undefined && dbtSqlOf(kind) !== context.cube.warehouse) {
    throw new CommandError(
      "not_set_up",
      "The configured warehouse and Cube use different SQL dialects.",
    );
  }
  if (kind === "snowflake") {
    const { select, order } = await snowflakeSelect(input);
    return `SELECT ROW_NUMBER() OVER (ORDER BY ${order}) AS dipper_n, TO_JSON(OBJECT_CONSTRUCT_KEEP_NULL(dipper_result.*)) AS dipper_row FROM (${select}) AS dipper_result ORDER BY dipper_n LIMIT ${String(most + 1)}`;
  }
  if (dbtSqlOf(kind) !== "duckdb") {
    throw new CommandError(
      "not_set_up",
      `Dipper can't check ${kind} SQL. warehouse.query supports DuckDB, DuckLake, MotherDuck and Snowflake.`,
    );
  }
  const select = await checkSelect(input);
  return `select row_number() over () as dipper_n, to_json(dipper_result)::varchar as dipper_row from (${select}) as dipper_result limit ${String(most + 1)}`;
}

const DIMENSIONS = [
  { name: "dipper_n", sql: "dipper_n", type: "number" },
  { name: "dipper_row", sql: "dipper_row", type: "string" },
];

const Source = Type.Object({ source: Type.String() });

/** Keeps a whole number too big for JavaScript, such as a long ID, as its digits. */
function exact(_key: string, value: unknown, context?: unknown): unknown {
  const whole = typeof value === "number" && Number.isInteger(value);
  return whole && !Number.isSafeInteger(value) && Value.Check(Source, context)
    ? context.source
    : value;
}

/** DuckDB writes a number that isn't one as a bare NaN or Infinity, which JSON doesn't allow. */
const NOT_A_NUMBER = /(?<=[:,[]\s*)-?(?:NaN|Infinity)(?=\s*[,}\]])/gu;

const Row = Type.Record(Type.String(), Type.Unknown());

/** A row's JSON, as the query's columns and their values. */
export function unpack(json: unknown): Record<string, unknown> {
  const text = typeof json === "string" ? json : "{}";
  let row: unknown;
  try {
    row = JSON.parse(text, exact);
  } catch {
    row = JSON.parse(text.replace(NOT_A_NUMBER, "null"), exact);
  }
  if (!Value.Check(Row, row)) {
    throw new CommandError("upstream", "Cube sent a row Dipper couldn't read.");
  }
  return row;
}

/** A value as a query gives it: text, or a list or record as its JSON, past the most is cut. */
function cut(value: unknown): unknown {
  const text = typeof value === "object" && value !== null ? JSON.stringify(value) : value;
  return typeof text === "string" && text.length > MOST_TEXT
    ? `${text.slice(0, MOST_TEXT)}…`
    : value;
}

interface Asked {
  readonly most?: number;
  /** Keeps long text whole, for a caller that works on the rows rather than sends them to an AI model. */
  readonly whole?: boolean;
}

/** Check every SELECT before creating a draft. Cube runs it as Dipper with every group. */
export async function queryWarehouse(
  context: Context,
  sql: string,
  { most = MOST_ROWS, whole = false }: Asked = {},
): Promise<Queried> {
  const checked = await checkedSql(context, sql, most);
  const n = `${CUBE}.dipper_n`;
  const found = await withStandaloneCube(
    context,
    probeCube(CUBE, checked, DIMENSIONS),
    async (cube) =>
      loadAsEveryGroup(
        context,
        cube,
        { dimensions: [n, `${CUBE}.dipper_row`], order: [[n, "asc"]], limit: most + 1 },
        (message) => `The warehouse couldn't run the query. ${message}`,
      ),
  );
  const rows = found.rows.slice(0, most).map((row) => {
    const values = unpack(row[`${CUBE}.dipper_row`]);
    return whole
      ? values
      : Object.fromEntries(Object.entries(values).map(([column, value]) => [column, cut(value)]));
  });
  return { rows, truncated: found.truncated || found.rows.length > most };
}
