// Alerts in the stack's Postgres (tables/update.ts), written against the one call the
// stores make of a database.
import { instant, rowsOf, type Sql } from "../db/sql.ts";
import { sqlItemStore } from "../schedule/store.ts";
import { StoredAlert } from "./schema.ts";
import type { AlertTable } from "./store.ts";

const COLUMNS = `a.id, a.owner, a.name, a.note, a.query, a.check_sql AS sql, a.schedule, a.channel,
  a.options, a.app, a.state, a.paused_reason AS "pausedReason",
  ${instant("a.created_at")} AS "createdAt", ${instant("a.updated_at")} AS "updatedAt"`;

const CREATE = `INSERT INTO alert (id, owner, name, note, query, check_sql, schedule, channel,
    options, app, state, paused_reason, created_at, updated_at)
  VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9::jsonb, $10, $11, $12, $13, $14)`;
const UPDATE = `UPDATE alert SET owner = $2, name = $3, note = $4, query = $5::jsonb,
    check_sql = $6, schedule = $7, channel = $8, options = $9::jsonb, app = $10, state = $11,
    paused_reason = $12, created_at = $13, updated_at = $14
  WHERE id = $1`;
const SET_STATE = `UPDATE alert SET state = $2, paused_reason = $3, updated_at = $4
  WHERE id = $1 AND updated_at = $5::timestamptz RETURNING id`;
const GET = `SELECT ${COLUMNS} FROM alert a WHERE a.id = $1`;
const LIST = `SELECT ${COLUMNS} FROM alert a
  WHERE $1::text IS NULL OR a.owner = $1
  ORDER BY a.created_at, a.id COLLATE "C"`;
const REMOVE = `DELETE FROM alert WHERE id = $1`;
const FORGET_COPIED = `DELETE FROM alert_run WHERE at < $1::timestamptz RETURNING id`;

function valuesOf(alert: StoredAlert): unknown[] {
  return [
    alert.id,
    alert.owner,
    alert.name,
    alert.note,
    JSON.stringify(alert.query),
    alert.sql,
    alert.schedule,
    alert.channel,
    JSON.stringify(alert.options),
    alert.app,
    alert.state,
    alert.pausedReason,
    alert.createdAt,
    alert.updatedAt,
  ];
}

/** Alerts in Postgres. */
export function sqlAlerts(sql: Sql): AlertTable {
  const crud = sqlItemStore(sql, {
    schema: StoredAlert,
    paramsOf: valuesOf,
    queries: {
      create: CREATE,
      get: GET,
      setState: SET_STATE,
      remove: REMOVE,
    },
  });
  return {
    ...crud,
    update: async (alert) => {
      await sql.query(UPDATE, valuesOf(alert));
    },
    list: async (owner) => rowsOf(StoredAlert, (await sql.query(LIST, [owner ?? null])).rows),
    forgetCopied: async (before) => (await sql.query(FORGET_COPIED, [before])).rows.length,
  };
}
