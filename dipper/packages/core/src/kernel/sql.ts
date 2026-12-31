// Runs and their log in the stack's Postgres. Work under way holds no connection: only taking a
// run, saving it, and keeping a claim use one.
import Type from "typebox";
import { instant, rowsOf, type Queries, type Sql } from "../db/sql.ts";
import { Line, NOTED, Run } from "./schema.ts";
import {
  asStored,
  LIST_LIMIT,
  MOST_NEEDING,
  type ListRuns,
  type Save,
  type WorkStore,
} from "./store.ts";

type Kind = "text" | "json" | "time";

/** Each field's column, and how it is kept. */
const RUN: readonly (readonly [keyof Run, string, Kind])[] = [
  ["id", "id", "text"],
  ["task", "task", "text"],
  ["input", "input", "json"],
  ["title", "title", "text"],
  ["work", "work", "json"],
  ["person", "person", "text"],
  ["askedBy", "asked_by", "text"],
  ["via", "via", "text"],
  ["origin", "origin", "text"],
  ["parent", "parent", "text"],
  ["step", "step", "text"],
  ["state", "state", "text"],
  ["due", "due", "time"],
  ["question", "question", "json"],
  ["yes", "yes", "text"],
  ["agreed", "agreed", "text"],
  ["change", "change", "text"],
  ["passed", "passed", "text"],
  ["began", "began", "text"],
  ["stuck", "stuck", "text"],
  ["poked", "poked", "text"],
  ["memo", "memo", "json"],
  ["result", "result", "json"],
  ["error", "error", "text"],
  ["tries", "tries", "text"],
  ["holder", "holder", "text"],
  ["lease", "lease", "time"],
  ["created", "created", "time"],
  ["updated", "updated", "time"],
  ["ended", "ended", "time"],
];
const LINE: readonly (readonly [keyof Line, string, Kind])[] = [
  ["run", "run", "text"],
  ["task", "task", "text"],
  ["person", "person", "text"],
  ["origin", "origin", "text"],
  ["at", "at", "time"],
  ["what", "what", "text"],
  ["by", "by", "text"],
  ["via", "via", "text"],
  ["shown", "shown", "text"],
  ["seen", "seen", "text"],
  ["target", "target", "text"],
  ["because", "because", "text"],
  ["outcome", "outcome", "text"],
  ["error", "error", "text"],
  ["body", "body", "text"],
];

type Columns = readonly (readonly [string, string, Kind])[];

const selected = (columns: Columns): string =>
  columns
    .map(([field, name, kind]) => `${kind === "time" ? instant(name) : name} AS "${field}"`)
    .join(", ");
const RUN_ROW = selected(RUN);
const LINE_ROW = selected(LINE);

/** Postgres keeps no zero byte in text, no half of a character, and no undefined in JSON. */
const clean = (value: unknown): unknown =>
  typeof value === "string" ? value.replaceAll("\0", "").toWellFormed() : value;
const kept = (value: unknown, kind: Kind): unknown =>
  kind === "json"
    ? JSON.stringify(value ?? null, (_key, each: unknown) => clean(each))
    : clean(value);

const insert = (table: string, columns: Columns): string =>
  `INSERT INTO ${table} (${columns.map(([, name]) => name).join(", ")})
   VALUES (${columns.map((_column, i) => `$${String(i + 1)}`).join(", ")})`;
const ADD_RUN = `${insert("run", RUN)} ON CONFLICT (id) DO NOTHING RETURNING id`;
const ADD_LINE = insert("action_log", LINE);
const PUT_RUN = `UPDATE run SET ${RUN.map(([, name], i) => `${name} = $${String(i + 1)}`).join(", ")}
  WHERE id = $1`;

const runValues = (run: Run): unknown[] => RUN.map(([field, , kind]) => kept(run[field], kind));

async function addRun(tx: Queries, run: Run): Promise<boolean> {
  return (await tx.query(ADD_RUN, runValues(run))).rows.length > 0;
}

async function addLines(tx: Queries, lines: readonly Line[]): Promise<void> {
  for (const line of lines) {
    await tx.query(
      ADD_LINE,
      LINE.map(([field, , kind]) => kept(line[field], kind)),
    );
  }
}

async function save(tx: Queries, { put = [], add = [], lines }: Save): Promise<void> {
  for (const run of put) {
    await tx.query(PUT_RUN, runValues(run));
  }
  for (const run of add) {
    await addRun(tx, run);
  }
  await addLines(tx, lines);
}

const CLAIM = `UPDATE run SET state = 'running', holder = $1, lease = $2, poked = false
  WHERE id = (
    SELECT id FROM run WHERE state IN ('ready', 'waiting') AND due <= $3 AND task = ANY($4)
      AND ($5::text IS NULL OR id = $5)
    ORDER BY due, seq LIMIT 1 FOR UPDATE SKIP LOCKED
  )
  RETURNING ${RUN_ROW}`;

const NEWEST = `SELECT ${RUN_ROW} FROM unnest($1::text[]) AS wanted(name) CROSS JOIN LATERAL (
    SELECT * FROM run WHERE run.origin = wanted.name AND run.parent IS NULL
      AND ($3::timestamptz IS NULL OR run.ended > $3)
      AND ($4::jsonb IS NULL OR run.result @> $4::jsonb)
    ORDER BY run.created DESC, run.seq DESC LIMIT $2
  ) AS newest ORDER BY origin, created DESC, seq DESC`;

const TOTAL = `SELECT origin, sum(coalesce(result->>$2, memo->>$2)::double precision) AS total
  FROM run WHERE origin = ANY($1) AND parent IS NULL GROUP BY origin`;
const Total = Type.Object({
  origin: Type.String(),
  total: Type.Union([Type.Number(), Type.Null()]),
});

/** Whether the run that started this one is still going, and may read its result. */
const PARENT_OPEN = `EXISTS (
    SELECT 1 FROM run AS above WHERE above.id = run.parent AND above.ended IS NULL
  )`;

const FORGET = `WITH gone AS (
    DELETE FROM run
    WHERE ended < $1 AND ($2::text IS NULL OR task = $2) AND NOT ${PARENT_OPEN}
    RETURNING id
  ), scrubbed AS (
    UPDATE action_log SET body = NULL
    WHERE run IN (SELECT id FROM gone) AND what = 'noted' AND body IS NOT NULL
  )
  SELECT id FROM gone`;

const NEEDING = `SELECT ${RUN_ROW} FROM run
  WHERE (stuck OR state = 'unknown') AND ($1::text IS NULL OR $1 IN (person, asked_by))
    AND NOT ($2 AND EXISTS (SELECT 1 FROM action_log WHERE action_log.run = run.id AND what = 'told'))
  ORDER BY seq DESC LIMIT ${String(MOST_NEEDING)}`;

const LIST = `SELECT ${RUN_ROW} FROM run
  WHERE parent IS NULL
    AND ($1::text IS NULL OR $1 IN (person, asked_by))
    AND ($2::text IS NULL OR ($2 = 'active' AND state IN ('ready', 'running', 'waiting')) OR state = $2)
    AND ($3::text IS NULL OR task = $3)
    AND ($4::text IS NULL
      OR strpos(lower(task), $4) > 0
      OR strpos(lower(coalesce(title, '')), $4) > 0
      OR ($1::text IS NOT NULL AND person = $1 AND strpos(lower(coalesce(work->>'summary', '')), $4) > 0))
  ORDER BY updated DESC, seq DESC LIMIT $5`;

type ReadRuns = (text: string, values: readonly unknown[]) => Promise<Run[]>;

function sqlHistory(
  sql: Sql,
  runs: ReadRuns,
): Pick<WorkStore, "from" | "newest" | "needing" | "list" | "total" | "clearContaining"> {
  return {
    from: async (origin) =>
      runs(`SELECT ${RUN_ROW} FROM run WHERE origin = $1 ORDER BY seq`, [origin]),
    newest: async (origins, each, which) =>
      runs(NEWEST, [
        ...[origins, each, which?.endedAfter ?? null],
        which === undefined ? null : JSON.stringify(which.result),
      ]),
    needing: async ({ of = null, untold = false } = {}) => runs(NEEDING, [of, untold]),
    list: async (which: ListRuns = {}) => {
      const trimmed = which.query?.trim().toLowerCase() ?? "";
      const needle = trimmed === "" ? null : trimmed;
      const limit = Math.min(which.limit ?? LIST_LIMIT.usual, LIST_LIMIT.most);
      return runs(LIST, [which.of ?? null, which.state ?? null, which.task ?? null, needle, limit]);
    },
    total: async (origins, field) =>
      new Map(
        rowsOf(Total, (await sql.query(TOTAL, [origins, field])).rows).map((row) => [
          row.origin,
          row.total ?? 0,
        ]),
      ),
    clearContaining: async (words, tasks, finishedOf) => {
      await sql.query(CLEAR_CONTAINING, [tasks, NOTED, finishedOf ?? null, asStored(words)]);
    },
  };
}

const RETIRE = `UPDATE run SET person = CASE WHEN person = $1 THEN $2 ELSE person END,
    asked_by = CASE WHEN asked_by = $1 THEN $2 ELSE asked_by END
  WHERE $1 IN (person, asked_by)`;

const retireIn =
  (sql: Sql): WorkStore["retirePerson"] =>
  async (person, former) => {
    await sql.query(RETIRE, [person, former]);
  };

/** The fact of the action stays. Only its words go with the work that held them. */
const CLEAR_LOG = `UPDATE action_log SET shown = NULL, target = NULL, error = NULL, body = NULL,
  because = CASE WHEN what = ANY($2) THEN NULL ELSE because END`;

const CLEAR_CONTAINING = `WITH cleared AS (
  UPDATE run SET input = 'null', title = NULL, work = NULL, memo = NULL, result = NULL, question = NULL, error = NULL
  WHERE task = ANY($1)
    AND ($3::text IS NULL OR (person = $3 AND ended IS NOT NULL AND NOT ${PARENT_OPEN}))
    AND EXISTS (
      SELECT 1 FROM unnest($4::text[]) AS stored(words)
      WHERE strpos(coalesce(input::text, ''), words) > 0
        OR strpos(coalesce(to_jsonb(title)::text, ''), words) > 0
        OR strpos(coalesce(work::text, ''), words) > 0
        OR strpos(coalesce(result::text, ''), words) > 0
        OR strpos(coalesce(memo::text, ''), words) > 0
    )
  RETURNING id
)
${CLEAR_LOG} WHERE run IN (SELECT id FROM cleared)`;

export function sqlWork(sql: Sql): WorkStore {
  const runs: ReadRuns = async (text, values) => rowsOf(Run, (await sql.query(text, values)).rows);
  return {
    add: async (run, lines) =>
      sql.transaction(async (tx) => {
        const added = await addRun(tx, run);
        await addLines(tx, added ? lines : []);
        return added;
      }),
    read: async (id) => (await runs(`SELECT ${RUN_ROW} FROM run WHERE id = $1`, [id])).at(0),
    children: async (id) => runs(`SELECT ${RUN_ROW} FROM run WHERE parent = $1 ORDER BY seq`, [id]),
    lines: async (id) =>
      rowsOf(
        Line,
        (await sql.query(`SELECT ${LINE_ROW} FROM action_log WHERE run = $1 ORDER BY seq`, [id]))
          .rows,
      ),
    claim: async ({ tasks, now, holder, lease, only = null }) =>
      (await runs(CLAIM, [holder, lease, now, tasks, only])).at(0),
    cut: async (tasks, now) =>
      runs(`SELECT ${RUN_ROW} FROM run WHERE state = 'running' AND lease < $1 AND task = ANY($2)`, [
        now,
        tasks,
      ]),
    renew: async (id, holder, lease) => {
      await sql.query("UPDATE run SET lease = $3 WHERE id = $1 AND holder = $2", [
        ...[id, holder, lease],
      ]);
    },
    change: async (ids, work) =>
      sql.transaction(async (tx) => {
        // In one order everywhere, so two saves that share runs can't each wait for the other.
        const { rows } = await tx.query(
          `SELECT ${RUN_ROW} FROM run WHERE id = ANY($1) ORDER BY id FOR UPDATE`,
          [ids],
        );
        const made = work(new Map(rowsOf(Run, rows).map((run) => [run.id, run])));
        if (made !== undefined) {
          await save(tx, made);
        }
        return made !== undefined;
      }),
    ...sqlHistory(sql, runs),
    retirePerson: retireIn(sql),
    clear: async (origin) =>
      sql.transaction(async (tx) => {
        await tx.query(
          `UPDATE run SET input = 'null', title = NULL, work = NULL, memo = NULL, result = NULL, question = NULL, error = NULL
           WHERE origin = $1`,
          [origin],
        );
        await tx.query(`${CLEAR_LOG} WHERE origin = $1`, [origin, NOTED]);
      }),
    forget: async (before, task) => (await sql.query(FORGET, [before, task ?? null])).rows.length,
  };
}
