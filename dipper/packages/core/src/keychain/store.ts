// The keychain: where Dipper keeps the keys and sign-ins it uses to reach other tools, for
// connections (concept/connections.md), AI providers (concept/models-and-usage.md#providers-and-keys)
// and MCP servers (concept/mcp-servers.md#sign-ins-and-keys).
// Rows hold only sealed text (seal.ts), and no command's context reaches them (store-types.ts).
import Type from "typebox";
import { rowsOf, type Sql } from "../db/sql.ts";

/** Whose row it is: a person's email in lowercase, or the workspace. */
export const WORKSPACE = "";

export interface KeychainRow {
  /** The MCP server's ID, a connection's as connections/service.ts writes it, or an AI provider's as ai/keys.ts does. */
  readonly server: string;
  readonly owner: string;
  /**
   * tokens: a person's sign-in. client: how Dipper is registered with the server's provider.
   * secret: the shared key, or the secret of the OAuth client an admin registered.
   * connection: an outside API's address and key.
   * ai: an AI provider's key, or TypeSafe's, and the address it is for.
   */
  readonly kind: "tokens" | "client" | "secret" | "connection" | "ai";
}

export interface Keychain {
  readonly get: (row: KeychainRow) => Promise<string | undefined>;
  readonly set: (row: KeychainRow, sealed: string) => Promise<void>;
  /** Every row of the kind, by server and then owner. */
  readonly list: (kind: KeychainRow["kind"]) => Promise<readonly KeychainRow[]>;
  /** Removes every row that matches. */
  readonly remove: (rows: Partial<KeychainRow>) => Promise<void>;
}

const Sealed = Type.Object({ sealed: Type.String() });
const Place = Type.Object({ server: Type.String(), owner: Type.String() });

// The table keeps the name it had when it held only MCP servers' keys.
const GET = `SELECT sealed FROM mcp_vault WHERE server = $1 AND owner = $2 AND kind = $3`;
const SET = `INSERT INTO mcp_vault (server, owner, kind, sealed, updated_at)
  VALUES ($1, $2, $3, $4, now())
  ON CONFLICT (server, owner, kind) DO UPDATE SET sealed = EXCLUDED.sealed, updated_at = now()`;
const LIST = `SELECT server, owner FROM mcp_vault WHERE kind = $1 ORDER BY server, owner`;
const REMOVE = `DELETE FROM mcp_vault
  WHERE ($1::text IS NULL OR server = $1)
    AND ($2::text IS NULL OR owner = $2)
    AND ($3::text IS NULL OR kind = $3)`;

export function sqlKeychain(sql: Sql): Keychain {
  return {
    get: async ({ server, owner, kind }) =>
      rowsOf(Sealed, (await sql.query(GET, [server, owner, kind])).rows)[0]?.sealed,
    set: async ({ server, owner, kind }, sealed) => {
      await sql.query(SET, [server, owner, kind, sealed]);
    },
    list: async (kind) =>
      rowsOf(Place, (await sql.query(LIST, [kind])).rows).map((row) => ({ ...row, kind })),
    remove: async ({ server, owner, kind }) => {
      await sql.query(REMOVE, [server ?? null, owner ?? null, kind ?? null]);
    },
  };
}

export function memoryKeychain(): Keychain {
  const rows = new Map<string, KeychainRow & { readonly sealed: string }>();
  const keyOf = ({ server, owner, kind }: KeychainRow) => JSON.stringify([server, owner, kind]);
  return {
    get: async (row) => Promise.resolve(rows.get(keyOf(row))?.sealed),
    set: async (row, sealed) => {
      const { server, owner, kind } = row;
      rows.set(keyOf(row), { server, owner, kind, sealed });
      return Promise.resolve();
    },
    list: async (kind) =>
      Promise.resolve(
        [...rows.values()]
          .filter((row) => row.kind === kind)
          .map(({ server, owner }) => ({ server, owner, kind }))
          .toSorted((a, b) => (keyOf(a) < keyOf(b) ? -1 : 1)),
      ),
    remove: async ({ server, owner, kind }) => {
      for (const [key, row] of rows) {
        const matches =
          (server ?? row.server) === row.server &&
          (owner ?? row.owner) === row.owner &&
          (kind ?? row.kind) === row.kind;
        if (matches) {
          rows.delete(key);
        }
      }
      return Promise.resolve();
    },
  };
}
