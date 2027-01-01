import Type from "typebox";
import { rowsOf, type Sql } from "../db/sql.ts";
import { InboxItem, InboxRow, type InboxThread } from "./schema.ts";
import { type Delivery, delivered, preserve, rowOf, type InboxStore } from "./store.ts";

const STATE = `jsonb_build_object('unread', unread, 'done', done, 'needsAnswer', needs_answer)`;
/** Request items from before Inbox requests were removed stay kept, and nobody is shown one. */
const NOT_REQUEST = (body: string): string => `${body}->>'source' IS DISTINCT FROM 'approval'`;
const GET = `SELECT t.body || ${STATE} AS item FROM inbox_member m
  JOIN inbox_thread t ON m.thread = t.id WHERE m.person = $1 AND t.id = $2
    AND ${NOT_REQUEST("t.body")}`;
const LIST = `SELECT m.summary || ${STATE} AS item FROM inbox_member m
  WHERE m.person = $1 AND ${NOT_REQUEST("m.summary")} ORDER BY updated_at DESC, thread`;

const INSERT = `INSERT INTO inbox_thread (id, version, body) VALUES ($1,$2,$3::jsonb)
  ON CONFLICT DO NOTHING RETURNING id`;
const UPDATE = `UPDATE inbox_thread SET version = $2, body = $3::jsonb
  WHERE id = $1 AND version = $2 - 1 RETURNING id`;
const MEMBER = `INSERT INTO inbox_member
  (thread, person, version, updated_at, summary, unread, done, needs_answer)
  VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8)
  ON CONFLICT (thread, person) DO UPDATE SET version = EXCLUDED.version,
    updated_at = EXCLUDED.updated_at, summary = EXCLUDED.summary,
    unread = CASE WHEN $9 THEN inbox_member.unread ELSE EXCLUDED.unread END,
    done = CASE WHEN $9 THEN inbox_member.done ELSE EXCLUDED.done END,
    needs_answer = EXCLUDED.needs_answer`;
const MARK = `UPDATE inbox_member SET done = coalesce($3,done),
  unread = coalesce($4, CASE WHEN coalesce($3,done) THEN false ELSE unread END)
  WHERE person = $1 AND thread = $2 AND ($5::integer IS NULL OR version = $5)
    AND ${NOT_REQUEST("summary")} RETURNING thread`;

async function save(sql: Sql, thread: InboxThread, delivery?: Delivery): Promise<boolean> {
  return sql.transaction(async (tx) => {
    const values = [thread.id, thread.version, JSON.stringify(thread)];
    const saved = await tx.query(thread.version === 1 ? INSERT : UPDATE, values);
    if (!saved.rows.length) {
      return false;
    }
    const { unread, needsAnswer, done, ...summary } = rowOf(delivered(thread, delivery));
    await tx.query(MEMBER, [
      thread.id,
      thread.starter,
      thread.version,
      thread.updatedAt,
      JSON.stringify(summary),
      unread,
      done,
      needsAnswer,
      preserve(delivery),
    ]);
    return true;
  });
}

export function sqlInbox(sql: Sql): InboxStore {
  return {
    count: async (person) => {
      const { rows } = await sql.query(
        `SELECT count(*)::integer AS n FROM inbox_member
         WHERE person=$1 AND unread AND NOT done AND ${NOT_REQUEST("summary")}`,
        [person],
      );
      return rowsOf(Type.Object({ n: Type.Integer() }), rows)[0]?.n ?? 0;
    },
    list: async (person) => {
      const { rows } = await sql.query(LIST, [person]);
      return rowsOf(InboxRow, rows.map(itemOf));
    },
    get: async (person, id) => {
      const { rows } = await sql.query(GET, [person, id]);
      return rowsOf(InboxItem, rows.map(itemOf))[0];
    },
    save: async (thread, delivery) => save(sql, thread, delivery),
    mark: async (person, { id, done, unread, version }) => {
      const result = await sql.query(MARK, [person, id, done, unread, version]);
      return result.rows.length > 0;
    },
    withdraw: async (person, ids) => {
      await sql.query(
        `DELETE FROM inbox_thread t USING inbox_member m
         WHERE m.thread = t.id AND m.person = $1 AND t.id = ANY($2)
           AND t.body->>'source' = 'suggestion'`,
        [person, ids],
      );
    },
    forgetPerson: async (person) => {
      await sql.query("DELETE FROM inbox_member WHERE person=$1", [person]);
    },
  };
}

function itemOf(row: unknown): unknown {
  return typeof row === "object" && row !== null && "item" in row ? row.item : undefined;
}
