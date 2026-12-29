// Each person's own settings for MCP servers' tools (concept/mcp-servers.md#what-may-run), in the
// stack's Postgres beside the pins. They only tighten the workspace's limits.
import Type from "typebox";
import { rowsOf, type Sql } from "../db/sql.ts";
import { McpUses } from "./schema.ts";

/** Where the choices live. People are emails in lowercase, and times are ISO 8601 instants. */
export interface McpChoiceStore {
  /** The person's settings for every server they changed one of, by the server's ID. */
  readonly list: (person: string) => Promise<ReadonlyMap<string, McpUses>>;
  readonly set: (
    person: string,
    choice: { readonly server: string; readonly uses: McpUses; readonly at: string },
  ) => Promise<void>;
  /** Drops everyone's settings for a server, so one added later under the same ID starts fresh. */
  readonly forget: (server: string) => Promise<void>;
  /** Drops this person's MCP tool choices so a reused email starts fresh. */
  readonly forgetPerson: (person: string) => Promise<void>;
}

const Row = Type.Object({ server: Type.String(), uses: McpUses });

const SET = `INSERT INTO mcp_choice (person, server, uses, updated_at) VALUES ($1, $2, $3::jsonb, $4)
  ON CONFLICT (person, server) DO UPDATE SET uses = EXCLUDED.uses, updated_at = EXCLUDED.updated_at`;
const LIST = `SELECT server, uses FROM mcp_choice WHERE person = $1 ORDER BY server COLLATE "C"`;
const FORGET = `DELETE FROM mcp_choice WHERE server = $1`;

/** The choices in Postgres: one row for each person and server. */
export function sqlMcpChoices(sql: Sql): McpChoiceStore {
  return {
    list: async (person) => {
      const rows = rowsOf(Row, (await sql.query(LIST, [person])).rows);
      return new Map(rows.map(({ server, uses }) => [server, uses]));
    },
    set: async (person, { server, uses, at }) => {
      await sql.query(SET, [person, server, JSON.stringify(uses), at]);
    },
    forget: async (server) => {
      await sql.query(FORGET, [server]);
    },
    forgetPerson: async (person) => {
      await sql.query("DELETE FROM mcp_choice WHERE person = $1", [person]);
    },
  };
}

/** The choices in memory. */
export function memoryMcpChoices(): McpChoiceStore {
  const choices = new Map<string, Map<string, McpUses>>();
  return {
    list: async (person) => Promise.resolve(new Map(choices.get(person))),
    set: async (person, { server, uses }) => {
      choices.set(person, new Map(choices.get(person)).set(server, uses));
      return Promise.resolve();
    },
    forget: async (server) => {
      for (const mine of choices.values()) {
        mine.delete(server);
      }
      return Promise.resolve();
    },
    forgetPerson: async (person) => {
      choices.delete(person);
      return Promise.resolve();
    },
  };
}
