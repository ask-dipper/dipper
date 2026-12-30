// Postgres persistence for custom app preferences and shared operational tables
// (tables/changes.ts — dedicated custom_apps schema separate from sign-in tables).
import { TableCount } from "@dipper/contracts";
import Type from "typebox";
import { instant, rowsOf, type Sql } from "../../db/sql.ts";
import {
  CustomRecord,
  type CustomAppStateStore,
  type InsertRecordInput,
  type UpdateRecordInput,
  type UpdateRecordResult,
} from "./state-store.ts";

const PrefRow = Type.Object({ value: Type.Unknown() });
const ExistsRow = Type.Object({ id: Type.String() });

const RECORD_COLUMNS = `id, version, data, created_by AS "createdBy",
  ${instant("created_at")} AS "createdAt",
  updated_by AS "updatedBy",
  ${instant("updated_at")} AS "updatedAt"`;

const GET_PREF = `SELECT value FROM custom_apps.preference
  WHERE app_id = $1 AND scope = $2 AND person = $3 AND pref_key = $4`;

const SET_PREF = `INSERT INTO custom_apps.preference (app_id, scope, person, pref_key, value, updated_at)
  VALUES ($1, $2, $3, $4, $5::jsonb, $6)
  ON CONFLICT (app_id, scope, person, pref_key)
  DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at`;

const DELETE_PREF = `DELETE FROM custom_apps.preference
  WHERE app_id = $1 AND scope = $2 AND person = $3 AND pref_key = $4`;

const FORGET_PREFS = `DELETE FROM custom_apps.preference
  WHERE scope = 'live' AND lower(person) = $1`;

/** The email keeps its case ahead of what the new name adds, so two cases of it never collide. */
const RETIRE_DRAFT_PREFS = `UPDATE custom_apps.preference
  SET person = person || substr($2::text, length($1::text) + 1)
  WHERE scope = 'draft' AND lower(person) = $1`;

const FIND_RECORDS = `SELECT ${RECORD_COLUMNS} FROM custom_apps.record
  WHERE app_id = $1 AND scope = $2 AND table_name = $3
    AND ($4::jsonb IS NULL OR data @> $4::jsonb)
  ORDER BY updated_at DESC, id DESC
  LIMIT $5`;

const GET_RECORD = `SELECT ${RECORD_COLUMNS} FROM custom_apps.record
  WHERE app_id = $1 AND scope = $2 AND table_name = $3 AND id = $4`;

const INSERT_RECORD = `INSERT INTO custom_apps.record
    (app_id, scope, table_name, id, entity_key, data, version, created_by, created_at, updated_by, updated_at)
  VALUES ($1, $2, $3, $4, $5, $6::jsonb, 1, $7, $8, $7, $8)
  RETURNING ${RECORD_COLUMNS}`;

const UPDATE_RECORD = `UPDATE custom_apps.record
  SET entity_key = $5, data = $6::jsonb, version = version + 1, updated_by = $7, updated_at = $8
  WHERE app_id = $1 AND scope = $2 AND table_name = $3 AND id = $4
    AND ($9::integer IS NULL OR version = $9)
  RETURNING ${RECORD_COLUMNS}`;

const EXISTS_RECORD = `SELECT id FROM custom_apps.record
  WHERE app_id = $1 AND scope = $2 AND table_name = $3 AND id = $4`;

const DELETE_RECORD = `DELETE FROM custom_apps.record
  WHERE app_id = $1 AND scope = $2 AND table_name = $3 AND id = $4
  RETURNING id`;

const COUNT_RECORDS = `SELECT table_name AS "table", count(*)::integer AS count
  FROM custom_apps.record WHERE app_id = $1 AND scope = $2
  GROUP BY table_name ORDER BY table_name`;

/** Wraps an update that returns table_name, to count what it moved from each table. */
const countMoved = (update: string): string => `WITH moved AS (${update} RETURNING table_name)
  SELECT table_name AS "table", count(*)::integer AS count
  FROM moved GROUP BY table_name ORDER BY table_name`;

const COPY_DRAFT_RECORDS = countMoved(`UPDATE custom_apps.record SET scope = 'live'
  WHERE app_id = $1 AND scope = 'draft' AND table_name = ANY($2::text[])`);

const KEEP_DRAFT_RECORDS = countMoved(`UPDATE custom_apps.record SET scope = 'kept', kept_at = $2
  WHERE app_id = $1 AND scope = 'draft'`);

const RESTORE_KEPT = countMoved(`UPDATE custom_apps.record SET scope = 'live', kept_at = NULL
  WHERE app_id = $1 AND scope = 'kept' AND table_name = $2`);

const FORGET_KEPT = `DELETE FROM custom_apps.record
  WHERE scope = 'kept' AND kept_at < $1
  RETURNING id`;

const CLEAR_DRAFT_PREFS = `DELETE FROM custom_apps.preference WHERE app_id = $1 AND scope = 'draft'`;
const CLEAR_DRAFT_RECORDS = `DELETE FROM custom_apps.record WHERE app_id = $1 AND scope = 'draft'`;
const CLEAR_APP_PREFS = `DELETE FROM custom_apps.preference WHERE app_id = $1`;
const CLEAR_APP_RECORDS = `DELETE FROM custom_apps.record WHERE app_id = $1`;

function filterJson(filter?: Readonly<Record<string, unknown>>): string | null {
  if (filter === undefined || Object.keys(filter).length === 0) {
    return null;
  }
  return JSON.stringify(filter);
}

async function insertSqlRecord(
  sql: Pick<Sql, "query">,
  input: InsertRecordInput,
): Promise<CustomRecord> {
  const params = [
    input.appId,
    input.scope,
    input.table,
    input.id,
    input.entityKey,
    JSON.stringify(input.data),
    input.person,
    input.at,
  ];
  const inserted = rowsOf(CustomRecord, (await sql.query(INSERT_RECORD, params)).rows)[0];
  if (inserted === undefined) {
    throw new Error("Postgres returned no row after inserting custom app record.");
  }
  return inserted;
}

async function updateSqlRecord(sql: Sql, input: UpdateRecordInput): Promise<UpdateRecordResult> {
  const params = [
    input.appId,
    input.scope,
    input.table,
    input.id,
    input.entityKey,
    JSON.stringify(input.data),
    input.person,
    input.at,
    input.expectedVersion ?? null,
  ];
  const updated = rowsOf(CustomRecord, (await sql.query(UPDATE_RECORD, params)).rows)[0];
  if (updated !== undefined) {
    return { status: "ok", record: updated };
  }
  if (input.expectedVersion === undefined) {
    return { status: "not_found" };
  }
  const exists = rowsOf(
    ExistsRow,
    (await sql.query(EXISTS_RECORD, [input.appId, input.scope, input.table, input.id])).rows,
  );
  return exists.length > 0 ? { status: "conflict" } : { status: "not_found" };
}

const retireIn =
  (sql: Sql): CustomAppStateStore["retirePerson"] =>
  async (person, former) =>
    sql.transaction(async (tx) => {
      await tx.query(FORGET_PREFS, [person]);
      await tx.query(RETIRE_DRAFT_PREFS, [person, former]);
    });

/** Custom app state store backed by the stack's Postgres database. */
export function sqlCustomState(sql: Sql): CustomAppStateStore {
  return {
    getPreference: async ({ appId, scope, person, key }) => {
      const rows = rowsOf(PrefRow, (await sql.query(GET_PREF, [appId, scope, person, key])).rows);
      return rows[0]?.value ?? null;
    },
    setPreference: async ({ appId, scope, person, key }, value, at) => {
      await sql.query(SET_PREF, [appId, scope, person, key, JSON.stringify(value), at]);
    },
    deletePreference: async ({ appId, scope, person, key }) => {
      await sql.query(DELETE_PREF, [appId, scope, person, key]);
    },
    retirePerson: retireIn(sql),
    findRecords: async ({ appId, scope, table, filter, limit }) =>
      rowsOf(
        CustomRecord,
        (await sql.query(FIND_RECORDS, [appId, scope, table, filterJson(filter), limit])).rows,
      ),
    getRecord: async ({ appId, scope, table, id }) =>
      rowsOf(CustomRecord, (await sql.query(GET_RECORD, [appId, scope, table, id])).rows)[0],
    insertRecord: async (input) => insertSqlRecord(sql, input),
    insertRecords: async (inputs) =>
      sql.transaction(async (tx) => {
        const inserted: CustomRecord[] = [];
        for (const input of inputs) {
          inserted.push(await insertSqlRecord(tx, input));
        }
        return inserted;
      }),
    countRecords: async (appId, scope) =>
      rowsOf(TableCount, (await sql.query(COUNT_RECORDS, [appId, scope])).rows),
    settleDraft: async ({ appId, copy, at }) =>
      sql.transaction(async (tx) => {
        const copied = await tx.query(COPY_DRAFT_RECORDS, [appId, copy]);
        const kept = await tx.query(KEEP_DRAFT_RECORDS, [appId, at]);
        await tx.query(CLEAR_DRAFT_PREFS, [appId]);
        return { copied: rowsOf(TableCount, copied.rows), kept: rowsOf(TableCount, kept.rows) };
      }),
    restoreKept: async (appId, table) =>
      rowsOf(TableCount, (await sql.query(RESTORE_KEPT, [appId, table])).rows)[0]?.count ?? 0,
    forgetKept: async (before) =>
      rowsOf(ExistsRow, (await sql.query(FORGET_KEPT, [before])).rows).length,
    updateRecord: async (input) => updateSqlRecord(sql, input),
    deleteRecord: async ({ appId, scope, table, id }) =>
      rowsOf(ExistsRow, (await sql.query(DELETE_RECORD, [appId, scope, table, id])).rows).length >
      0,
    clearDraftScope: async (appId) => {
      await sql.transaction(async (tx) => {
        await tx.query(CLEAR_DRAFT_PREFS, [appId]);
        await tx.query(CLEAR_DRAFT_RECORDS, [appId]);
      });
    },
    clearApp: async (appId) => {
      await sql.transaction(async (tx) => {
        await tx.query(CLEAR_APP_PREFS, [appId]);
        await tx.query(CLEAR_APP_RECORDS, [appId]);
      });
    },
  };
}
