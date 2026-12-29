// Which news (steps.ts) this workspace's people have been sent in their Inboxes (passes/news.ts).
import Type from "typebox";
import { rowsOf, type Sql } from "../db/sql.ts";

export interface NewsSent {
  /** The IDs of the news already dealt with. Empty until the first look. */
  readonly list: () => Promise<string[]>;
  readonly add: (ids: readonly string[]) => Promise<void>;
}

const Row = Type.Object({ id: Type.String() });

export function sqlNewsSent(sql: Sql): NewsSent {
  return {
    list: async () =>
      rowsOf(Row, (await sql.query("SELECT id FROM news_sent")).rows).map(({ id }) => id),
    add: async (ids) => {
      await sql.query(
        "INSERT INTO news_sent (id) SELECT jsonb_array_elements_text($1::jsonb) ON CONFLICT DO NOTHING",
        [JSON.stringify(ids)],
      );
    },
  };
}

export function memoryNewsSent(): NewsSent {
  const sent = new Set<string>();
  return {
    list: async () => Promise.resolve([...sent]),
    add: async (ids) => {
      for (const id of ids) {
        sent.add(id);
      }
      return Promise.resolve();
    },
  };
}
