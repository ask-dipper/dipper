import Type from "typebox";
import { InboxPermission } from "./content.ts";
import { rowsOf, type Sql } from "../db/sql.ts";
import { InboxItem, InboxRow, type InboxThread } from "./schema.ts";
import {
  currentNotice,
  preserve,
  type Delivery,
  delivered,
  rowOf,
  type InboxStore,
  type Arrival,
} from "./store.ts";

const STATE = `jsonb_build_object('unread', unread, 'done', done, 'needsAnswer', needs_answer)`;
const GET = `SELECT t.body || ${STATE} AS item FROM inbox_member m
  JOIN inbox_thread t ON m.thread = t.id WHERE m.person = $1 AND t.id = $2`;
const LIST = `SELECT m.summary || ${STATE} AS item FROM inbox_member m
  WHERE m.person = $1 ORDER BY updated_at DESC, thread`;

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
  WHERE person = $1 AND thread = $2 AND ($5::integer IS NULL OR version = $5) RETURNING thread`;

const Next = Type.Object({ routine: Type.String(), thread: Type.String(), message: Type.String() });
const ENQUEUE = `INSERT INTO inbox_trigger (routine,thread,message,sender)
  SELECT id,$2,$3,$4 FROM routine WHERE id=$1 AND state='active' AND senders ? $4 FOR SHARE
  ON CONFLICT DO NOTHING`;

// A waiting row can become a different question or a quiet completion without changing
// its run ID. Hold that row through publication so completing it cannot miss this notice.
const LATEST = `SELECT request_id AS "requestId", outcome = 'waiting' AS waiting,
    continuation->>'questionId' AS "questionId"
  FROM routine_run WHERE routine=$1 AND outcome NOT IN ('quiet', 'skipped')
    AND (outcome <> 'waiting' OR continuation->>'questionId' IS NOT NULL)
  ORDER BY at DESC, id DESC LIMIT 1 FOR SHARE`;

const Latest = Type.Object({
  requestId: Type.Union([Type.String(), Type.Null()]),
  waiting: Type.Boolean(),
  questionId: Type.Union([Type.String(), Type.Null()]),
});

async function save(
  sql: Sql,
  thread: InboxThread,
  readBy?: Delivery,
  arrivals: readonly Arrival[] = [],
): Promise<boolean> {
  return sql.transaction(async (tx) => {
    if (typeof readBy === "object" && "routine" in readBy) {
      const { rows } = await tx.query(LATEST, [readBy.routine]);
      if (!currentNotice(thread, rowsOf(Latest, rows)[0], readBy.retire)) {
        return true;
      }
    }
    const values = [thread.id, thread.version, JSON.stringify(thread)];
    const saved = await tx.query(thread.version === 1 ? INSERT : UPDATE, values);
    if (!saved.rows.length) {
      return false;
    }
    for (const person of thread.participants) {
      const { unread, needsAnswer, done, ...summary } = rowOf(delivered(thread, person, readBy));
      await tx.query(MEMBER, [
        thread.id,
        person,
        thread.version,
        thread.updatedAt,
        JSON.stringify(summary),
        unread,
        done,
        needsAnswer,
        preserve(person, readBy),
      ]);
    }
    for (const event of arrivals) {
      await tx.query(ENQUEUE, [
        event.routine,
        thread.id,
        event.message,
        thread.messages.at(-1)?.author,
      ]);
    }
    return true;
  });
}

function privateLinks(sql: Sql): Pick<InboxStore, "discussion" | "linkDiscussion"> {
  return {
    discussion: async (person, id) => {
      const { rows } = await sql.query(
        "SELECT discussion FROM inbox_member WHERE person=$1 AND thread=$2 AND discussion IS NOT NULL",
        [person, id],
      );
      return rowsOf(Type.Object({ discussion: Type.String() }), rows)[0]?.discussion;
    },
    linkDiscussion: async (person, id, old, conversation) => {
      const { rows } = await sql.query(
        "UPDATE inbox_member SET discussion=$4 WHERE person=$1 AND thread=$2 AND discussion IS NOT DISTINCT FROM $3 RETURNING thread",
        [person, id, old ?? null, conversation],
      );
      return rows.length > 0;
    },
  };
}

function permissions(sql: Sql): Pick<InboxStore, "permissions" | "grant" | "revoke"> {
  return {
    permissions: async (owner) => {
      const { rows } = await sql.query(
        "SELECT grant_body AS item FROM inbox_permission WHERE owner = $1 ORDER BY id",
        [owner],
      );
      return rowsOf(InboxPermission, rows.map(itemOf));
    },
    grant: async (owner, permission) => {
      await sql.query(
        "INSERT INTO inbox_permission (owner,id,grant_body) VALUES ($1,$2,$3::jsonb)",
        [owner, permission.id, JSON.stringify(permission)],
      );
    },
    revoke: async (owner, id) => {
      await sql.query("DELETE FROM inbox_permission WHERE owner = $1 AND id = $2", [owner, id]);
    },
  };
}

export function sqlInbox(sql: Sql): InboxStore {
  return {
    ...privateLinks(sql),
    next: async (routine) => {
      const { rows } = await sql.query(
        "SELECT routine,thread,message FROM inbox_trigger WHERE routine=$1 ORDER BY position LIMIT 1",
        [routine],
      );
      return rowsOf(Next, rows)[0];
    },
    consumed: async (routine, message) => {
      await sql.query("DELETE FROM inbox_trigger WHERE routine=$1 AND message=$2", [
        routine,
        message,
      ]);
    },
    count: async (person) => {
      const { rows } = await sql.query(
        "SELECT count(*)::integer AS n FROM inbox_member WHERE person=$1 AND unread AND NOT done",
        [person],
      );
      return rowsOf(Type.Object({ n: Type.Integer() }), rows)[0]?.n ?? 0;
    },
    ...permissions(sql),
    remove: async (owner, id, version) => {
      const { rows } = await sql.query(
        "DELETE FROM inbox_thread WHERE body->>'starter' = $1 AND id = $2 AND version = $3 RETURNING id",
        [owner, id, version],
      );
      return rows.length > 0;
    },
    list: async (person) => {
      const { rows } = await sql.query(LIST, [person]);
      return rowsOf(InboxRow, rows.map(itemOf));
    },
    get: async (person, id) => {
      const { rows } = await sql.query(GET, [person, id]);
      return rowsOf(InboxItem, rows.map(itemOf))[0];
    },
    save: async (thread, readBy, arrivals) => save(sql, thread, readBy, arrivals),
    mark: async (person, { id, done, unread, version }) => {
      const result = await sql.query(MARK, [person, id, done, unread, version]);
      return result.rows.length > 0;
    },
  };
}

function itemOf(row: unknown): unknown {
  return typeof row === "object" && row !== null && "item" in row ? row.item : undefined;
}
