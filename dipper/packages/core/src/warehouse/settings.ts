// What Dipper may say of the client's warehouse (concept/data-stack.md#what-dipper-knows-of-the-warehouse):
// which kind it is and the name of the database Cube reads, from Cube's own settings in the
// client's .env. Names only: nothing here reads the account, an address, the user, the role, a key,
// or a password, so none can reach a command's answer or an AI model. config.ts calls
// warehouseSettings with the environment, so this module reads none itself.
import { quotedName } from "./sql-text.ts";

/** The warehouse by kind and name, with no way in. */
export interface WarehouseFacts {
  /** The warehouse as Cube names it, such as snowflake, or ducklake or motherduck for DuckDB reading one. */
  readonly kind: string;
  /** The database Cube reads, where the warehouse has named databases. */
  readonly database?: string;
}

/** The SQL a dbt model is written in: DuckDB for DuckLake and MotherDuck, otherwise the warehouse’s own. */
export const dbtSqlOf = (kind: string): string =>
  kind === "ducklake" || kind === "motherduck" ? "duckdb" : kind;

/** A configured database's name in quotes. Snowflake holds a name made without them in capitals. */
export const quotedDatabase = (kind: string, database: string): string =>
  quotedName(kind === "snowflake" ? database.toUpperCase() : database);

type Env = Readonly<Record<string, string | undefined>>;

/** A kind as Cube writes one: a plain lowercase word. */
const KIND = /^[a-z][a-z0-9-]*$/u;

/** A database's name and nothing more: no address, port, login, or space. */
const NAME = /^[A-Za-z_][A-Za-z0-9_$-]*$/u;

/** A plain database name from CUBEJS_DB_NAME, or nothing. */
function databaseOf(env: Env): { database?: string } {
  const database = (env["CUBEJS_DB_NAME"] ?? "").trim();
  return NAME.test(database) ? { database } : {};
}

/**
 * DuckDB with the motherduck extension is MotherDuck, with the database the client names. DuckDB
 * reading a DuckLake is a lake; DuckDB alone is DuckDB. The extension's name says which, so
 * nothing reads MotherDuck's token.
 */
function duck(env: Env): WarehouseFacts {
  const extensions = (env["CUBEJS_DB_DUCKDB_EXTENSIONS"] ?? "").toLowerCase().split(/[\s,]+/u);
  if (extensions.includes("motherduck")) {
    return { kind: "motherduck", ...databaseOf(env) };
  }
  return { kind: extensions.includes("ducklake") ? "ducklake" : "duckdb" };
}

/**
 * The warehouse Cube reads, from CUBEJS_DB_TYPE, and its database, from CUBEJS_DB_NAME. Unset, or
 * set to something that isn't a kind, it is DuckDB, as Cube's SQL is (config.ts).
 */
export function warehouseSettings(env: Env): WarehouseFacts {
  const type = (env["CUBEJS_DB_TYPE"] ?? "").trim().toLowerCase();
  if (type === "" || type === "duckdb" || !KIND.test(type)) {
    return duck(env);
  }
  return { kind: type, ...databaseOf(env) };
}
