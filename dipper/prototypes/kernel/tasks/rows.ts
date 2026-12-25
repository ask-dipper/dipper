// Work on rows: put two lists together, and save rows in a table that SQL can join.
import Type, { type Static } from "typebox";
import type { Db } from "../kernel/db.ts";
import { Refused, type Task } from "../kernel/types.ts";

const Rows = Type.Array(Type.Record(Type.String(), Type.Unknown()));
const Join = Type.Object({ rows: Rows, add: Rows, on: Type.String() });

export const join: Task = {
  name: "rows.join",
  about: "Adds one list's columns to another where a column matches",
  input: Join,
  output: Type.Object({ rows: Rows }),
  changes: false,
  async run({ rows, add, on }: Static<typeof Join>) {
    const byKey = new Map(add.map((row) => [row[on], row]));
    if (byKey.size !== add.length) throw new Refused(`${on} isn't different on every row to add.`);
    return { result: { rows: rows.map((row) => ({ ...row, ...byKey.get(row[on]) })) } };
  },
};

const NAME = "^[a-z][a-z0-9_]{0,50}$";
const Save = Type.Object({
  table: Type.String({ pattern: NAME }),
  key: Type.String({ pattern: NAME }),
  /** Kept on every row, such as the week they are for. */
  also: Type.Optional(Type.Record(Type.String({ pattern: NAME }), Type.Unknown())),
  rows: Rows,
});
type Save = Static<typeof Save>;
const BATCH = 500;

/** Rows live in Postgres here. In Dipper they belong in the warehouse, never in a git file. */
export const save = (db: Db): Task => ({
  name: "table.save",
  about: "Saves rows in one of the workspace's own tables",
  input: Save,
  output: Type.Object({ table: Type.String(), saved: Type.Number(), added: Type.Number() }),
  changes: true,
  safeAgain: true, // By key, so the same rows twice are the same table.
  needs: "tables.write",
  target: ({ table }: Save) => table,
  ask: ({ table, rows, key }: Save) =>
    `Save ${rows.length.toLocaleString("en-US")} rows in the table ${table}, one per ${key}. A row that is already there is replaced.`,
  async run({ table, key, also = {}, rows }: Save) {
    const full = rows.map((row) => ({ ...row, ...also }) as Record<string, unknown>);
    const columns = [...new Set(full.flatMap((row) => Object.keys(row)))];
    const odd = columns.find((column) => !new RegExp(NAME).test(column));
    if (odd !== undefined) throw new Refused(`${odd} can't be a column name.`);
    const keys = new Set(full.map((row) => row[key]));
    if (keys.has(undefined) || keys.has(null) || keys.size !== full.length) {
      throw new Refused(`${key} must have a different value on every row.`);
    }
    const number = (column: string): boolean =>
      full.some((row) => row[column] != null) && full.every((row) => row[column] == null || typeof row[column] === "number");
    const saved = await db.tx(async (sql) => {
      await sql.query("CREATE SCHEMA IF NOT EXISTS saved");
      await sql.query(`CREATE TABLE IF NOT EXISTS saved.${table} (${key} text PRIMARY KEY)`);
      for (const column of columns) {
        await sql.query(`ALTER TABLE saved.${table} ADD COLUMN IF NOT EXISTS "${column}" ${number(column) ? "double precision" : "text"}`);
      }
      let added = 0;
      for (let from = 0; from < full.length; from += BATCH) {
        const names = columns.map((column) => `"${column}"`).join(", ");
        const updates = columns.map((column) => `"${column}" = excluded."${column}"`).join(", ");
        const done = await sql.query(
          `INSERT INTO saved.${table} (${names})
           SELECT ${names} FROM jsonb_populate_recordset(null::saved.${table}, $1::jsonb)
           ON CONFLICT (${key}) DO UPDATE SET ${updates} RETURNING (xmax = 0) AS added`,
          [JSON.stringify(full.slice(from, from + BATCH))],
        );
        added += done.filter((row) => row["added"]).length;
      }
      return added;
    });
    return { result: { table: `saved.${table}`, saved: full.length, added: saved } };
  },
});
