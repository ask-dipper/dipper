// What Dipper may say of the client's warehouse (concept/data-stack.md#what-dipper-knows-of-the-warehouse):
// which kind it is and the name of the database Cube reads, from Cube's own settings in the
// client's .env. Names only: nothing here reads the account, an address, the user, the role, a key,
// or a password, so none can reach a command's answer or an AI model. config.ts calls
// warehouseSettings with the environment, so this module reads none itself.

/** The warehouses Cube reads for Dipper's clients (concept/data-stack.md#warehouse). */
export type Warehouse = "duckdb" | "snowflake";

/** The warehouse by kind and name, with no way in. */
export interface WarehouseFacts {
  /** The warehouse as Cube names it, such as snowflake. */
  readonly kind: string;
  /** The database Cube reads, where the warehouse has named databases. */
  readonly database?: string;
}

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
 * The warehouse Cube reads, from CUBEJS_DB_TYPE, and its database, from CUBEJS_DB_NAME. Unset, or
 * set to something that isn't a kind, it is DuckDB, as Cube's SQL is (config.ts).
 */
export function warehouseSettings(env: Env): WarehouseFacts {
  const type = (env["CUBEJS_DB_TYPE"] ?? "").trim().toLowerCase();
  if (type === "" || type === "duckdb" || !KIND.test(type)) {
    return { kind: "duckdb" };
  }
  return { kind: type, ...databaseOf(env) };
}
