// The record of what functions changed in other tools (concept/connections.md#the-record), in the
// stack's Postgres. Each change is written down before it is sent, as one that may or may not have
// happened, so one that is cut off is never lost.
import { rowsOf, type Sql } from "../db/sql.ts";
import { OutsideChange } from "./schema.ts";

/** What came of a change, once the tool answered. */
export type ChangeEnd = Pick<OutsideChange, "state" | "status" | "answer">;

export interface ChangeStore {
  readonly add: (change: OutsideChange) => Promise<void>;
  readonly end: (id: string, end: ChangeEnd) => Promise<void>;
  /** The newest first, for one connection or all of them. */
  readonly list: (filter: {
    readonly connection?: string | undefined;
    readonly limit: number;
  }) => Promise<OutsideChange[]>;
  /** Deletes those made before this instant, and says how many. */
  readonly forget: (before: string) => Promise<number>;
}

const ADD = `INSERT INTO outside_change
    (id, at, person, function, connection, request, state, status, answer)
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`;
const END = `UPDATE outside_change SET state = $2, status = $3, answer = $4 WHERE id = $1`;
const LIST = `SELECT id, to_char(at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS at,
    person, function, connection, request, state, status, answer
  FROM outside_change WHERE $1::text IS NULL OR connection = $1 ORDER BY seq DESC LIMIT $2`;
const FORGET = `DELETE FROM outside_change WHERE at < $1::timestamptz RETURNING id`;

export function sqlChanges(sql: Sql): ChangeStore {
  return {
    add: async (change) => {
      const { id, at, person, connection, request, state, status, answer } = change;
      const values = [id, at, person, change.function, connection, request, state, status, answer];
      await sql.query(ADD, values);
    },
    end: async (id, { state, status, answer }) => {
      await sql.query(END, [id, state, status, answer]);
    },
    list: async ({ connection, limit }) =>
      rowsOf(OutsideChange, (await sql.query(LIST, [connection ?? null, limit])).rows),
    forget: async (before) => (await sql.query(FORGET, [before])).rows.length,
  };
}

export function memoryChanges(): ChangeStore {
  let kept: OutsideChange[] = [];
  return {
    add: async (change) => {
      kept = [change, ...kept];
      return Promise.resolve();
    },
    end: async (id, end) => {
      kept = kept.map((each) => (each.id === id ? { ...each, ...end } : each));
      return Promise.resolve();
    },
    list: async ({ connection, limit }) =>
      Promise.resolve(
        kept
          .filter((each) => connection === undefined || each.connection === connection)
          .slice(0, limit),
      ),
    forget: async (before) => {
      const old = kept.filter(({ at }) => at < before).length;
      kept = kept.filter(({ at }) => at >= before);
      return Promise.resolve(old);
    },
  };
}
