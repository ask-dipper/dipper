// Routines in the stack's Postgres (tables/changes.ts).
import Type from "typebox";
import { instant, rowsOf, type Sql } from "../db/sql.ts";
import { sqlItemStore } from "../schedule/store.ts";
import { SavedStanding } from "./checks/schema.ts";
import { StoredRoutine } from "./schema.ts";
import type { RoutineTable } from "./store.ts";

const COLUMNS = `rt.id, rt.owner, rt.workspace, rt.name, rt.kind, rt.schedule, rt.condition AS "check",
  ${instant("rt.run_at")} AS "runAt", rt.prompt, rt.skill,
  rt.skill_inputs AS "skillInputs", rt.task, rt.delivery, rt.channel, rt.conversation, rt.grants,
  rt.state, rt.paused_reason AS "pausedReason",
  ${instant("rt.created_at")} AS "createdAt", ${instant("rt.updated_at")} AS "updatedAt"`;

const CREATE = `INSERT INTO routine (id, owner, name, kind, schedule, run_at, prompt, skill,
    skill_inputs, delivery, conversation, grants, state, paused_reason, created_at, updated_at, task, condition, channel)
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11, $12::jsonb, $13, $14, $15, $16, $17::jsonb, $18::jsonb, $19)`;

const SET_SETTINGS = `UPDATE routine SET name = $2, schedule = $3, run_at = $4,
    prompt = $5, skill = $6, skill_inputs = $7::jsonb, delivery = $8, updated_at = $9,
    task = $11::jsonb, condition = $12::jsonb, channel = $13
  WHERE id = $1 AND updated_at = $10::timestamptz RETURNING id`;

const SET_HOLDING = `UPDATE routine SET owner = $2, workspace = $3::jsonb, conversation = $4,
    grants = $5::jsonb, updated_at = $6
  WHERE id = $1 AND updated_at = $7::timestamptz RETURNING id`;

const SET_GRANTS = `UPDATE routine SET grants = $2::jsonb,
    updated_at = greatest(updated_at + interval '1 millisecond', $4::timestamptz)
  WHERE id = $1 AND grants = $3::jsonb RETURNING id`;

const SET_STATE = `UPDATE routine SET state = $2, paused_reason = $3, updated_at = $4
  WHERE id = $1 AND updated_at = $5::timestamptz RETURNING id`;

const SET_TEXT = `UPDATE routine SET prompt = $2, skill_inputs = $3::jsonb, task = $6::jsonb,
    condition = $8::jsonb
  WHERE id = $1 AND prompt IS NOT DISTINCT FROM $4 AND skill_inputs = $5::jsonb
    AND task IS NOT DISTINCT FROM $7::jsonb AND condition IS NOT DISTINCT FROM $9::jsonb RETURNING id`;

const SET_CONVERSATION = `UPDATE routine SET conversation = $2 WHERE id = $1`;

const GET = `SELECT ${COLUMNS} FROM routine rt WHERE rt.id = $1`;

const LIST = `SELECT ${COLUMNS} FROM routine rt
  WHERE ($1::text IS NULL OR rt.owner = $1)
    AND ($2::text IS NULL OR rt.conversation = $2)
  ORDER BY rt.created_at, rt.id COLLATE "C"`;

const STANDING = `SELECT standing FROM routine WHERE id = $1 AND standing IS NOT NULL`;
const Standing = Type.Object({ standing: SavedStanding });
const SET_STANDING = `UPDATE routine SET standing = $2::jsonb WHERE id = $1`;

const REMOVE = `DELETE FROM routine WHERE id = $1`;

const FORGET_COPIED = `DELETE FROM routine_run WHERE at < $1::timestamptz RETURNING id`;

/** No task, check or workspace is SQL's null, not a null in JSON. */
const asJson = (value: StoredRoutine["task" | "check" | "workspace"]): string | null =>
  value ? JSON.stringify(value) : null;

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
    asJson(routine.task),
    asJson(routine.check),
    routine.channel ?? null,
  ];
}

// A person's routine has no workspace, a scheduled one no check, and one with a prompt no task, just as in the
// in-memory store.
function withoutNulls({ check, task, workspace, channel, ...rest }: StoredRoutine): StoredRoutine {
  return {
    ...rest,
    ...(check ? { check } : {}),
    ...(task ? { task } : {}),
    ...(workspace ? { workspace } : {}),
    ...(channel ? { channel } : {}),
  };
}

/** Routines in Postgres. */
export function sqlRoutines(sql: Sql): RoutineTable {
  const crud = sqlItemStore(sql, {
    schema: StoredRoutine,
    paramsOf,
    queries: {
      create: CREATE,
      get: GET,
      setState: SET_STATE,
      remove: REMOVE,
    },
  });
  return {
    ...crud,
    get: async (id) => {
      const routine = await crud.get(id);
      return routine && withoutNulls(routine);
    },
    list: async (filter) =>
      rowsOf(
        StoredRoutine,
        (await sql.query(LIST, [filter?.owner ?? null, filter?.conversation ?? null])).rows,
      ).map(withoutNulls),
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
        asJson(settings.task),
        asJson(settings.check),
        settings.channel ?? null,
      ]);
      return rows.length > 0;
    },
    setHolding: async (id, { owner, workspace, conversation, grants, updatedAt }, prev) => {
      const { rows } = await sql.query(SET_HOLDING, [
        ...[id, owner, asJson(workspace), conversation, JSON.stringify(grants), updatedAt, prev],
      ]);
      return rows.length > 0;
    },
    forgetCopied: async (before) => (await sql.query(FORGET_COPIED, [before])).rows.length,
    standing: async (id) =>
      rowsOf(Standing, (await sql.query(STANDING, [id])).rows).at(0)?.standing,
    setStanding: async (id, standing) => {
      await sql.query(SET_STANDING, [id, JSON.stringify(standing)]);
    },
    ...sqlRoutineEdits(sql),
  };
}

function sqlRoutineEdits(
  sql: Sql,
): Pick<RoutineTable, "setGrants" | "setText" | "setConversation"> {
  return {
    setGrants: async (id, grants, previous, at) => {
      const { rows } = await sql.query(SET_GRANTS, [
        id,
        JSON.stringify(grants),
        JSON.stringify(previous),
        at,
      ]);
      return rows.length > 0;
    },
    setText: async (id, { prompt, skillInputs, task, check }, previous) => {
      const { rows } = await sql.query(SET_TEXT, [
        id,
        prompt,
        JSON.stringify(skillInputs),
        previous.prompt,
        JSON.stringify(previous.skillInputs),
        asJson(task),
        asJson(previous.task),
        asJson(check),
        asJson(previous.check),
      ]);
      return rows.length > 0;
    },
    setConversation: async (id, conversation) => {
      await sql.query(SET_CONVERSATION, [id, conversation]);
    },
  };
}
