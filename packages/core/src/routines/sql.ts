// Routines and their runs in the stack's Postgres (db/changes.ts).
import { instant, rowsOf, type Sql } from "../db/sql.ts";
import { sqlItemStore } from "../schedule/store.ts";
import { Routine, RoutineRun, WaitingRoutine } from "./schema.ts";
import type { RoutineStore, StoredRoutine } from "./store.ts";

const LAST_RUN = `(SELECT jsonb_build_object('at', ${instant("r.at")}, 'outcome', r.outcome)
  FROM routine_run r WHERE r.routine = rt.id ORDER BY r.at DESC, r.id DESC LIMIT 1)`;

const SPEND_USD = `coalesce((SELECT sum(r.cost_usd) FROM routine_run r WHERE r.routine = rt.id), 0)::float8`;

const COLUMNS = `rt.id, rt.owner, rt.name, rt.kind, rt.schedule,
  ${instant("rt.run_at")} AS "runAt", rt.prompt, rt.skill,
  rt.skill_inputs AS "skillInputs", rt.delivery, rt.conversation, rt.grants,
  rt.state, rt.paused_reason AS "pausedReason",
  ${instant("rt.created_at")} AS "createdAt", ${instant("rt.updated_at")} AS "updatedAt",
  ${LAST_RUN} AS "lastRun", ${SPEND_USD} AS "spendUsd"`;

const CREATE = `INSERT INTO routine (id, owner, name, kind, schedule, run_at, prompt, skill,
    skill_inputs, delivery, conversation, grants, state, paused_reason, created_at, updated_at)
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11, $12::jsonb, $13, $14, $15, $16)`;

const UPDATE = `UPDATE routine SET owner = $2, name = $3, kind = $4, schedule = $5, run_at = $6,
    prompt = $7, skill = $8, skill_inputs = $9::jsonb, delivery = $10, conversation = $11,
    grants = $12::jsonb, state = $13, paused_reason = $14, created_at = $15, updated_at = $16
  WHERE id = $1`;

const SET_SETTINGS = `UPDATE routine SET name = $2, schedule = $3, run_at = $4,
    prompt = $5, skill = $6, skill_inputs = $7::jsonb, delivery = $8, updated_at = $9
  WHERE id = $1 AND updated_at = $10::timestamptz RETURNING id`;

const SET_GRANTS = `UPDATE routine SET grants = $2::jsonb,
    updated_at = greatest(updated_at + interval '1 millisecond', $4::timestamptz)
  WHERE id = $1 AND grants = $3::jsonb RETURNING id`;

const SET_STATE = `UPDATE routine SET state = $2, paused_reason = $3, updated_at = $4
  WHERE id = $1 AND updated_at = $5::timestamptz RETURNING id`;

const SET_CONVERSATION = `UPDATE routine SET conversation = $2 WHERE id = $1`;

const GET = `SELECT ${COLUMNS} FROM routine rt WHERE rt.id = $1`;

const LIST = `SELECT ${COLUMNS} FROM routine rt
  WHERE ($1::text IS NULL OR rt.owner = $1)
    AND ($2::text IS NULL OR rt.conversation = $2)
  ORDER BY rt.created_at, rt.id COLLATE "C"`;

const REMOVE = `DELETE FROM routine WHERE id = $1`;

const ADD_RUN = `INSERT INTO routine_run (routine, at, outcome, summary, error, conversation, cost_usd, request_id, continuation)
  SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb WHERE EXISTS (SELECT FROM routine WHERE id = $1)
  ON CONFLICT (routine, request_id) DO UPDATE SET outcome = excluded.outcome,
    summary = excluded.summary, error = excluded.error, cost_usd = excluded.cost_usd, continuation = NULL
  WHERE routine_run.outcome = 'waiting' AND excluded.outcome <> 'waiting'
  RETURNING id`;

const WAITING = `SELECT routine AS "routineId", request_id AS "requestId", ${instant("at")} AS at, continuation
  FROM routine_run WHERE conversation = $1 AND outcome = 'waiting' AND continuation IS NOT NULL`;

const RUNS = `SELECT ${instant("at")} AS at, outcome, summary, error, conversation,
    cost_usd::float8 AS "costUsd"
  FROM routine_run
  WHERE routine = $1
    AND ($3::text IS NULL OR coalesce(summary, '') ILIKE $3 ESCAPE '\\' OR coalesce(error, '') ILIKE $3 ESCAPE '\\')
    AND ($4::timestamptz IS NULL OR at >= $4::timestamptz)
    AND ($5::timestamptz IS NULL OR at <= $5::timestamptz)
  ORDER BY at DESC, id DESC
  LIMIT $2`;

const FORGET_RUNS = `WITH gone AS (DELETE FROM routine_run WHERE at < $1::timestamptz RETURNING 1)
  SELECT count(*)::int AS runs FROM gone`;

function paramsOf(routine: StoredRoutine): unknown[] {
  return [
    routine.id,
    routine.owner,
    routine.name,
    routine.kind,
    routine.schedule,
    routine.runAt,
    routine.prompt,
    routine.skill,
    JSON.stringify(routine.skillInputs),
    routine.delivery,
    routine.conversation,
    JSON.stringify(routine.grants),
    routine.state,
    routine.pausedReason,
    routine.createdAt,
    routine.updatedAt,
  ];
}

function escapeLike(text: string): string {
  return text.replaceAll(/[\\%_]/g, "\\$&");
}

/** Routines in Postgres. */
export function sqlRoutines(sql: Sql): RoutineStore {
  const crud = sqlItemStore(sql, {
    schema: Routine,
    paramsOf,
    queries: {
      create: CREATE,
      get: GET,
      update: UPDATE,
      setState: SET_STATE,
      remove: REMOVE,
      forgetRuns: FORGET_RUNS,
    },
  });
  return {
    ...crud,
    list: async (filter) =>
      rowsOf(
        Routine,
        (await sql.query(LIST, [filter?.owner ?? null, filter?.conversation ?? null])).rows,
      ),
    setSettings: async (id, settings, prev) => {
      const { name, schedule, runAt, prompt, skill, skillInputs, delivery, updatedAt } = settings;
      const { rows } = await sql.query(SET_SETTINGS, [
        id,
        name,
        schedule,
        runAt,
        prompt,
        skill,
        JSON.stringify(skillInputs),
        delivery,
        updatedAt,
        prev,
      ]);
      return rows.length > 0;
    },
    setGrants: async (id, grants, previous, at) => {
      const { rows } = await sql.query(SET_GRANTS, [
        id,
        JSON.stringify(grants),
        JSON.stringify(previous),
        at,
      ]);
      return rows.length > 0;
    },
    setConversation: async (id, conversation) => {
      await sql.query(SET_CONVERSATION, [id, conversation]);
    },
    ...sqlRoutineRuns(sql),
  };
}

function sqlRoutineRuns(sql: Sql): Pick<RoutineStore, "addRun" | "waiting" | "runs"> {
  return {
    addRun: async (
      id,
      { at, outcome, summary, error, conversation, costUsd },
      requestId,
      continuation,
    ) => {
      const { rows } = await sql.query(ADD_RUN, [
        id,
        at,
        outcome,
        summary,
        error,
        conversation,
        costUsd,
        requestId ?? null,
        continuation === undefined ? null : JSON.stringify(continuation),
      ]);
      return rows.length > 0;
    },
    waiting: async (conversation) =>
      rowsOf(WaitingRoutine, (await sql.query(WAITING, [conversation])).rows),
    runs: async (id, { limit, query, from, to }) => {
      const pattern = query === undefined || query === "" ? null : `%${escapeLike(query)}%`;
      return rowsOf(
        RoutineRun,
        (await sql.query(RUNS, [id, limit, pattern, from ?? null, to ?? null])).rows,
      );
    },
  };
}
