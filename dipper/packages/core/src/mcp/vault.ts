// Where sign-ins and keys for MCP servers are kept (concept/mcp-servers.md#sign-ins-and-keys). Rows
// hold only sealed text (seal.ts), and no command's context reaches them (store-types.ts).
import Type from "typebox";
import { rowsOf, type Sql } from "../db/sql.ts";

/** Whose row it is: a person's email in lowercase, or the workspace. */
export const WORKSPACE = "";

export interface VaultRow {
  readonly server: string;
  readonly owner: string;
  /**
   * tokens: a person's sign-in. client: how Dipper is registered with the server's provider.
   * secret: the shared key, or the secret of the OAuth client an admin registered.
   */
  readonly kind: "tokens" | "client" | "secret";
}

export interface McpVault {
  readonly get: (row: VaultRow) => Promise<string | undefined>;
  readonly set: (row: VaultRow, sealed: string) => Promise<void>;
  /** Seals new text in a row that is still there, and never brings back one that was removed. */
  readonly replace: (row: VaultRow, sealed: string) => Promise<void>;
  /** Removes every row that matches. */
  readonly remove: (rows: Partial<VaultRow>) => Promise<void>;
}

const Sealed = Type.Object({ sealed: Type.String() });

const GET = `SELECT sealed FROM mcp_vault WHERE server = $1 AND owner = $2 AND kind = $3`;
const SET = `INSERT INTO mcp_vault (server, owner, kind, sealed, updated_at)
  VALUES ($1, $2, $3, $4, now())
  ON CONFLICT (server, owner, kind) DO UPDATE SET sealed = EXCLUDED.sealed, updated_at = now()`;
const REPLACE = `UPDATE mcp_vault SET sealed = $4, updated_at = now()
  WHERE server = $1 AND owner = $2 AND kind = $3`;
const REMOVE = `DELETE FROM mcp_vault
  WHERE ($1::text IS NULL OR server = $1)
    AND ($2::text IS NULL OR owner = $2)
    AND ($3::text IS NULL OR kind = $3)`;

export function sqlMcpVault(sql: Sql): McpVault {
  return {
    get: async ({ server, owner, kind }) =>
      rowsOf(Sealed, (await sql.query(GET, [server, owner, kind])).rows)[0]?.sealed,
    set: async ({ server, owner, kind }, sealed) => {
      await sql.query(SET, [server, owner, kind, sealed]);
    },
    replace: async ({ server, owner, kind }, sealed) => {
      await sql.query(REPLACE, [server, owner, kind, sealed]);
    },
    remove: async ({ server, owner, kind }) => {
      await sql.query(REMOVE, [server ?? null, owner ?? null, kind ?? null]);
    },
  };
}

export function memoryMcpVault(): McpVault {
  const rows = new Map<string, VaultRow & { readonly sealed: string }>();
  const keyOf = ({ server, owner, kind }: VaultRow) => JSON.stringify([server, owner, kind]);
  return {
    get: async (row) => Promise.resolve(rows.get(keyOf(row))?.sealed),
    set: async (row, sealed) => {
      const { server, owner, kind } = row;
      rows.set(keyOf(row), { server, owner, kind, sealed });
      return Promise.resolve();
    },
    replace: async (row, sealed) => {
      const kept = rows.get(keyOf(row));
      if (kept !== undefined) {
        rows.set(keyOf(row), { ...kept, sealed });
      }
      return Promise.resolve();
    },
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
