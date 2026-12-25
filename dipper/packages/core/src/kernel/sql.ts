// Runs and their log in the stack's Postgres. Work under way holds no connection: only taking a
// run, saving it, and keeping a claim use one.
import Type from "typebox";
import { instant, rowsOf, type Queries, type Sql } from "../db/sql.ts";
import { Act, Line, NOTED, Run } from "./schema.ts";
import { MOST_NEEDING, type Acted, type Among, type Save, type WorkStore } from "./store.ts";

type Kind = "text" | "json" | "time";

/** Each field's column, and how it is kept. */
const RUN: readonly (readonly [keyof Run, string, Kind])[] = [
  ["id", "id", "text"],
  ["task", "task", "text"],
  ["input", "input", "json"],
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
  ["act", "act", "json"],
  ["acted", "acted", "time"],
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
const ADD_LINE = insert("run_log", LINE);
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
    ORDER BY run.created DESC, run.seq DESC LIMIT $2
  ) AS newest ORDER BY origin, created DESC, seq DESC`;

const TOTAL = `SELECT origin, sum(coalesce(result->>$2, memo->>$2)::double precision) AS total
  FROM run WHERE origin = ANY($1) AND parent IS NULL GROUP BY origin`;
const Total = Type.Object({
  origin: Type.String(),
  total: Type.Union([Type.Number(), Type.Null()]),
});

const FORGET = `DELETE FROM run WHERE ended < $1 AND ($2::text IS NULL OR task = $2)
  AND (acted IS NULL OR act->>'once' IS NULL) AND NOT EXISTS (
    SELECT 1 FROM run AS above WHERE above.id = run.parent AND above.ended IS NULL
  )
  RETURNING id`;

/** Held until its save ends, so two changes that share one of these are weighed one after another. */
const LOCK = "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))";
const OTHERS = `SELECT task, act, ${instant("acted")} AS acted, state = 'running' AND began AS now
  FROM run WHERE acted IS NOT NULL AND act IS NOT NULL AND NOT id = ANY($1) AND (
    (task = $2 AND (acted > $3 OR act->>'once' = $4))
    OR (state = 'running' AND began AND act->'touches' ?| $5::text[])
  )`;
const Other = Type.Object({
  ...{ task: Type.String(), act: Act, acted: Type.String(), now: Type.Boolean() },
});

async function othersOf(
  tx: Queries,
  ids: readonly string[],
  { task, since, once, touches }: Among,
): Promise<Acted[]> {
  // In one order everywhere, and before any run is held.
  for (const each of [task, ...touches].toSorted()) {
    await tx.query(LOCK, [`work ${each}`]);
  }
  return rowsOf(Other, (await tx.query(OTHERS, [ids, task, since, once, touches])).rows);
}

const NEEDING = `SELECT ${RUN_ROW} FROM run
  WHERE (stuck OR state = 'unknown') AND ($1::text IS NULL OR $1 IN (person, asked_by))
    AND NOT ($2 AND EXISTS (SELECT 1 FROM run_log WHERE run_log.run = run.id AND what = 'told'))
  ORDER BY seq DESC LIMIT ${String(MOST_NEEDING)}`;

type ReadRuns = (text: string, values: readonly unknown[]) => Promise<Run[]>;

function sqlHistory(
  sql: Sql,
  runs: ReadRuns,
): Pick<WorkStore, "from" | "newest" | "needing" | "total"> {
  return {
    from: async (origin) =>
      runs(`SELECT ${RUN_ROW} FROM run WHERE origin = $1 ORDER BY seq`, [origin]),
    newest: async (origins, each) => runs(NEWEST, [origins, each]),
    needing: async ({ of = null, untold = false } = {}) => runs(NEEDING, [of, untold]),
    total: async (origins, field) =>
      new Map(
        rowsOf(Total, (await sql.query(TOTAL, [origins, field])).rows).map((row) => [
          row.origin,
          row.total ?? 0,
        ]),
      ),
  };
}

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
        (await sql.query(`SELECT ${LINE_ROW} FROM run_log WHERE run = $1 ORDER BY seq`, [id])).rows,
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
    change: async (ids, work, among) =>
      sql.transaction(async (tx) => {
        const others = among === undefined ? [] : await othersOf(tx, ids, among);
        // In one order everywhere, so two saves that share runs can't each wait for the other.
        const { rows } = await tx.query(
          `SELECT ${RUN_ROW} FROM run WHERE id = ANY($1) ORDER BY id FOR UPDATE`,
          [ids],
        );
        const made = work(new Map(rowsOf(Run, rows).map((run) => [run.id, run])), others);
        if (made !== undefined) {
          await save(tx, made);
        }
        return made !== undefined;
      }),
    ...sqlHistory(sql, runs),
    clear: async (origin) =>
      sql.transaction(async (tx) => {
        await tx.query(
          `UPDATE run SET input = 'null', memo = NULL, result = NULL, question = NULL, error = NULL
           WHERE origin = $1`,
          [origin],
        );
        await tx.query(
          `UPDATE run_log SET shown = NULL, target = NULL, error = NULL,
             because = CASE WHEN what = ANY($2) THEN NULL ELSE because END
           WHERE origin = $1`,
          [origin, NOTED],
        );
      }),
    forget: async (before, task) => (await sql.query(FORGET, [before, task ?? null])).rows.length,
  };
}
