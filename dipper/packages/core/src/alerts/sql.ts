// Alerts and their runs in the stack's Postgres (tables.ts), written against the one call the
// stores make of a database.
import { instant, rowsOf, type Sql } from "../db/sql.ts";
import { sqlItemStore } from "../schedule/store.ts";
import { Alert, AlertRun } from "./schema.ts";
import type { AlertStore, StoredAlert } from "./store.ts";

const LAST_RUN = `(SELECT jsonb_build_object('at', ${instant("r.at")}, 'outcome', r.outcome)
    FROM alert_run r WHERE r.alert = a.id ORDER BY r.at DESC, r.id DESC LIMIT 1)`;

const COLUMNS = `a.id, a.owner, a.name, a.note, a.query, a.check_sql AS sql, a.schedule, a.channel,
  a.options, a.app, a.state, a.paused_reason AS "pausedReason",
  ${instant("a.created_at")} AS "createdAt", ${instant("a.updated_at")} AS "updatedAt",
  ${instant("a.checked_since")} AS "checkedSince", ${instant("a.told_at")} AS "toldAt",
  ${LAST_RUN} AS "lastRun"`;

const CREATE = `INSERT INTO alert (id, owner, name, note, query, check_sql, schedule, channel,
    options, app, state, paused_reason, created_at, updated_at, checked_since)
  VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9::jsonb, $10, $11, $12, $13, $14, $15)`;
const UPDATE = `UPDATE alert SET owner = $2, name = $3, note = $4, query = $5::jsonb,
    check_sql = $6, schedule = $7, channel = $8, options = $9::jsonb, app = $10, state = $11,
    paused_reason = $12, created_at = $13, updated_at = $14, checked_since = $15,
    told_at = CASE WHEN checked_since = $15 THEN told_at END
  WHERE id = $1 AND updated_at = $16::timestamptz RETURNING id`;
const SET_STATE = `UPDATE alert SET state = $2, paused_reason = $3, updated_at = $4
  WHERE id = $1 AND updated_at = $5::timestamptz RETURNING id`;
const GET = `SELECT ${COLUMNS} FROM alert a WHERE a.id = $1`;
const LIST = `SELECT ${COLUMNS} FROM alert a
  WHERE $1::text IS NULL OR a.owner = $1
  ORDER BY a.created_at, a.id COLLATE "C"`;
const REMOVE = `DELETE FROM alert WHERE id = $1`;
const ADD_RUN = `WITH told AS (
    UPDATE alert SET told_at = CASE WHEN $3 = 'true' THEN $2::timestamptz END
    WHERE id = $1 AND checked_since <= $2::timestamptz AND ($3 = 'false' OR ($3 = 'true' AND $6)))
  INSERT INTO alert_run (alert, at, outcome, check_row, error, sent, as_of)
  SELECT $1, $2::timestamptz, $3, $4::jsonb, $5, $6, $7 WHERE EXISTS (SELECT FROM alert WHERE id = $1)`;
const RUNS = `SELECT ${instant("at")} AS at, outcome, check_row AS row, as_of AS "asOf", error, sent
  FROM alert_run WHERE alert = $1 ORDER BY at DESC, id DESC LIMIT $2`;

const FORGET_RUNS = `WITH gone AS (DELETE FROM alert_run WHERE at < $1::timestamptz RETURNING 1)
  SELECT count(*)::int AS runs FROM gone`;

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
    alert.checkedSince,
  ];
}

/** Alerts in Postgres. */
export function sqlAlerts(sql: Sql): AlertStore {
  const crud = sqlItemStore(sql, {
    schema: Alert,
    paramsOf: valuesOf,
    queries: {
      create: CREATE,
      get: GET,
      setState: SET_STATE,
      remove: REMOVE,
      forgetRuns: FORGET_RUNS,
    },
  });
  return {
    ...crud,
    update: async (alert, prev) =>
      (await sql.query(UPDATE, [...valuesOf(alert), prev])).rows.length > 0,
    list: async (owner) => rowsOf(Alert, (await sql.query(LIST, [owner ?? null])).rows),
    addRun: async (id, { at, outcome, row, asOf, error, sent }) => {
      const json = row === null ? null : JSON.stringify(row);
      await sql.query(ADD_RUN, [id, at, outcome, json, error, sent, asOf]);
    },
    runs: async (id, limit) => rowsOf(AlertRun, (await sql.query(RUNS, [id, limit])).rows),
  };
}
