// Routines in the stack's Postgres (tables/changes.ts).
import Type from "typebox";
import { instant, rowsOf, storable, type Sql } from "../db/sql.ts";
import { SavedStanding } from "./checks/schema.ts";
import { StoredRoutine } from "./schema.ts";
import type { RoutineTable } from "./store.ts";

const COLUMNS = `rt.id, rt.owner, rt.name, rt.kind, rt.schedule, rt.condition AS "check",
  ${instant("rt.run_at")} AS "runAt", rt.prompt, rt.skill,
  rt.skill_inputs AS "skillInputs", rt.task, rt.delivery, rt.channel, rt.conversation,
  rt.state, rt.paused_reason AS "pausedReason",
  ${instant("rt.created_at")} AS "createdAt", ${instant("rt.updated_at")} AS "updatedAt"`;

const CREATE = `INSERT INTO routine (id, owner, name, kind, schedule, run_at, prompt, skill,
    skill_inputs, delivery, conversation, state, paused_reason, created_at, updated_at, task, condition, channel)
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11, $12, $13, $14, $15, $16::jsonb, $17::jsonb, $18)`;

const SET_SETTINGS = `UPDATE routine SET name = $2, schedule = $3, run_at = $4,
    prompt = $5, skill = $6, skill_inputs = $7::jsonb, delivery = $8, updated_at = $9,
    task = $11::jsonb, condition = $12::jsonb, channel = $13
  WHERE id = $1 AND updated_at = $10::timestamptz RETURNING id`;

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

/** No task or check is SQL's null, not a null in JSON. */
const asJson = (value: StoredRoutine["task" | "check"]): string | null =>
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
    routine.state,
    routine.pausedReason,
    routine.createdAt,
    routine.updatedAt,
    asJson(routine.task),
    asJson(routine.check),
    routine.channel ?? null,
  ];
}

// A scheduled routine has no check, and one with a prompt no task, just as in the
// in-memory store.
function withoutNulls({ check, task, channel, ...rest }: StoredRoutine): StoredRoutine {
  return {
    ...rest,
    ...(check ? { check } : {}),
    ...(task ? { task } : {}),
    ...(channel ? { channel } : {}),
  };
}

/** Routines in Postgres. */
export function sqlRoutines(sql: Sql): RoutineTable {
  return {
    create: async (routine) => {
      await sql.query(CREATE, paramsOf(routine));
    },
    get: async (id) =>
      rowsOf(StoredRoutine, (await sql.query(GET, [id])).rows).map(withoutNulls)[0],
    setState: async (id, { state, pausedReason, updatedAt }, prev) => {
      // The reason can quote a run's error, which may be any text at all.
      const reason = storable(pausedReason);
      const { rows } = await sql.query(SET_STATE, [id, state, reason, updatedAt, prev]);
      return rows.length > 0;
    },
    remove: async (id) => {
      await sql.query(REMOVE, [id]);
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
    standing: async (id) =>
      rowsOf(Standing, (await sql.query(STANDING, [id])).rows).at(0)?.standing,
    setStanding: async (id, standing) => {
      await sql.query(SET_STANDING, [id, JSON.stringify(standing)]);
    },
    ...sqlRoutineEdits(sql),
  };
}

function sqlRoutineEdits(sql: Sql): Pick<RoutineTable, "setText" | "setConversation"> {
  return {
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
