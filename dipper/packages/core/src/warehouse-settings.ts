// The warehouse Cube reads (concept/data-stack.md#what-dipper-knows-of-the-warehouse): whose SQL
// Dipper writes and the name of the database, from Cube's own settings in the client's .env.
// Names only: nothing here reads the account, an address, the user, the role, a key, or a
// password, so none can reach a command's answer or an AI model. config.ts calls warehouseSettings
// with the environment, so this module reads none itself.

/** Snowflake, for clients. DuckDB, for the made-up Acme and tests. */
export type Warehouse = "duckdb" | "snowflake";

/** The warehouse by name, with no way in. */
export interface WarehouseSettings {
  /** The warehouse Cube reads, whose SQL a member Dipper writes is in. Unset, it is DuckDB. */
  readonly warehouse?: Warehouse;
  /** The Snowflake database Cube reads, for warehouse.get. */
  readonly database?: string;
}

type Env = Readonly<Record<string, string | undefined>>;

/** A database's name and nothing more: no address, port, login, or space. */
const NAME = /^[A-Za-z_][A-Za-z0-9_$-]*$/u;

/** The warehouse from CUBEJS_DB_TYPE, and its database, where CUBEJS_DB_NAME is a plain name. */
export function warehouseSettings(env: Env): WarehouseSettings {
  const type = (env["CUBEJS_DB_TYPE"] ?? "").trim().toLowerCase();
  if (type === "" || type === "duckdb") {
    return {};
  }
  if (type !== "snowflake") {
    throw new Error("CUBEJS_DB_TYPE must be snowflake, the only warehouse a workspace can use.");
  }
  const database = (env["CUBEJS_DB_NAME"] ?? "").trim();
  return { warehouse: "snowflake", ...(NAME.test(database) ? { database } : {}) };
}
