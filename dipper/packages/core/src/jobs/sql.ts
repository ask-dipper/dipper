// Jobs and their log in the stack's Postgres. A job under way holds no connection: only taking it,
// saving it, and keeping a claim use one.
import Type from "typebox";
import { instant, rowsOf, type Queries, type Sql } from "../db/sql.ts";
import { Job, Line } from "./schema.ts";
import { asStored, LIST_LIMIT, type JobStore } from "./store.ts";

/** The columns that hold JSON and instants. Every other one is kept as it is. */
const JSONS: ReadonlySet<string> = new Set(["input", "progress", "result"]);
const TIMES: ReadonlySet<string> = new Set(["due", "lease", "created", "updated", "ended", "at"]);
const JOB = Object.keys(Job.properties);
const LINE = Object.keys(Line.properties);

const selected = (columns: readonly string[]): string =>
  columns.map((name) => (TIMES.has(name) ? `${instant(name)} AS ${name}` : name)).join(", ");
const JOB_ROW = selected(JOB);

/** Postgres keeps no zero byte in text, no half of a character, and no undefined in JSON. */
const clean = (value: unknown): unknown =>
  typeof value === "string" ? value.replaceAll("\0", "").toWellFormed() : value;
const valuesOf = (columns: readonly string[], row: Job | Line): unknown[] =>
  columns.map((name) => {
    const value: unknown = Reflect.get(row, name);
    return JSONS.has(name)
      ? JSON.stringify(value ?? null, (_key, each: unknown) => clean(each))
      : clean(value);
  });

const insert = (table: string, columns: readonly string[]): string =>
  `INSERT INTO ${table} (${columns.join(", ")})
   VALUES (${columns.map((_column, i) => `$${String(i + 1)}`).join(", ")})`;
const ADD_JOB = `${insert("job", JOB)} ON CONFLICT (id) DO NOTHING RETURNING id`;
const ADD_LINE = insert("action_log", LINE);
const PUT_JOB = `UPDATE job SET ${JOB.map((name, i) => `${name} = $${String(i + 1)}`).join(", ")}
  WHERE id = $1`;

const addLine = async (tx: Queries, line: Line) => tx.query(ADD_LINE, valuesOf(LINE, line));

const CLAIM = `UPDATE job SET status = 'running', holder = $1, lease = $2, updated = $3,
    attempts = attempts + CASE WHEN status = 'running' THEN 1 ELSE 0 END
  WHERE id = (
    SELECT id FROM job WHERE (
        (status = 'queued' AND due <= $3) OR (status = 'running' AND lease < $3)
      ) AND kind = ANY($4) AND CASE WHEN slow THEN $5::boolean ELSE $6::boolean END
      AND ($7::text IS NULL OR id = $7)
    ORDER BY due, seq LIMIT 1 FOR UPDATE SKIP LOCKED
  )
  RETURNING ${JOB_ROW}`;

const NEWEST = `SELECT ${JOB_ROW} FROM unnest($1::text[]) AS wanted(name) CROSS JOIN LATERAL (
    SELECT * FROM job WHERE job.origin = wanted.name
      AND ($3::timestamptz IS NULL OR job.ended > $3)
      AND ($4::jsonb IS NULL OR job.result @> $4::jsonb)
    ORDER BY job.created DESC, job.seq DESC LIMIT $2
  ) AS newest ORDER BY origin, created DESC, seq DESC`;

const TOTAL = `SELECT origin, sum(coalesce(result->>$2, progress->>$2)::double precision) AS total
  FROM job WHERE origin = ANY($1) GROUP BY origin`;
const Total = Type.Object({
  origin: Type.String(),
  total: Type.Union([Type.Number(), Type.Null()]),
});

const LIST = `SELECT ${JOB_ROW} FROM job
  WHERE ($1::text IS NULL OR person = $1)
    AND ($2::text IS NULL OR status = $2 OR ($2 = 'active' AND ended IS NULL))
    AND ($3::text IS NULL OR kind = $3) AND strpos(lower(kind), $4) > 0
  ORDER BY updated DESC, seq DESC LIMIT $5`;

const BLANK = "UPDATE job SET input = 'null', progress = 'null', result = 'null', error = NULL";
/** The fact of the action stays. Only its words go with the job that held them. */
const CLEAR_LOG = `UPDATE action_log SET shown = NULL, target = NULL, error = NULL, body = NULL,
    because = CASE WHEN what IN ('agreed', 'declined', 'settled') THEN NULL ELSE because END`;
const CLEAR_CONTAINING = `WITH cleared AS (
    ${BLANK} WHERE kind = ANY($1) AND EXISTS (
      SELECT 1 FROM unnest($2::text[]) AS stored(words)
      WHERE strpos(concat_ws(' ', input, progress, result), words) > 0
    ) RETURNING id
  )
  ${CLEAR_LOG} WHERE run IN (SELECT id FROM cleared)`;

type History = Pick<JobStore, "open" | "newest" | "list" | "total">;
type ReadJobs = (text: string, values: readonly unknown[]) => Promise<Job[]>;

const sqlHistory = (sql: Sql, jobs: ReadJobs): History => ({
  open: async (origin) =>
    jobs(`SELECT ${JOB_ROW} FROM job WHERE origin = $1 AND ended IS NULL ORDER BY seq`, [origin]),
  newest: async (origins, each, which) => {
    const result = which === undefined ? null : JSON.stringify(which.result);
    return jobs(NEWEST, [origins, each, which?.endedAfter ?? null, result]);
  },
  list: async ({ of, status, kind, query, limit = LIST_LIMIT.usual } = {}) => {
    const needle = query?.trim().toLowerCase() ?? "";
    const most = Math.min(limit, LIST_LIMIT.most);
    return jobs(LIST, [of ?? null, status ?? null, kind ?? null, needle, most]);
  },
  total: async (origins, field) => {
    const { rows } = await sql.query(TOTAL, [origins, field]);
    return new Map(rowsOf(Total, rows).map(({ origin, total }) => [origin, total ?? 0]));
  },
});

export function sqlJobs(sql: Sql): JobStore {
  const jobs: ReadJobs = async (text, values) => rowsOf(Job, (await sql.query(text, values)).rows);
  return {
    add: async (job, line) =>
      sql.transaction(async (tx) => {
        const added = (await tx.query(ADD_JOB, valuesOf(JOB, job))).rows.length > 0;
        if (added) {
          await addLine(tx, line);
        }
        return added;
      }),
    read: async (id) => (await jobs(`SELECT ${JOB_ROW} FROM job WHERE id = $1`, [id])).at(0),
    lines: async (id) => {
      const text = `SELECT ${selected(LINE)} FROM action_log WHERE run = $1 ORDER BY seq`;
      return rowsOf(Line, (await sql.query(text, [id])).rows);
    },
    claim: async ({ kinds, quick, slow, only = null, now, holder, lease }) =>
      (await jobs(CLAIM, [holder, lease, now, kinds, slow, quick, only])).at(0),
    renew: async (id, holder, lease) => {
      await sql.query("UPDATE job SET lease = $3 WHERE id = $1 AND holder = $2", [
        ...[id, holder, lease],
      ]);
    },
    change: async (id, work) =>
      sql.transaction(async (tx) => {
        const { rows } = await tx.query(`SELECT ${JOB_ROW} FROM job WHERE id = $1 FOR UPDATE`, [
          id,
        ]);
        const job = rowsOf(Job, rows).at(0);
        const saved = job === undefined ? undefined : work(job);
        if (saved === undefined) {
          return false;
        }
        await tx.query(PUT_JOB, valuesOf(JOB, saved.put));
        if (saved.line !== undefined) {
          await addLine(tx, saved.line);
        }
        return true;
      }),
    ...sqlHistory(sql, jobs),
    retirePerson: async (person, former) => {
      await sql.query("UPDATE job SET person = $2 WHERE person = $1", [person, former]);
    },
    clear: async (origin) => {
      await sql.transaction(async (tx) => {
        await tx.query(`${BLANK} WHERE origin = $1`, [origin]);
        // By origin, since lines outlive the jobs they are about.
        await tx.query(`${CLEAR_LOG} WHERE origin = $1`, [origin]);
      });
    },
    clearContaining: async (text, kinds) => {
      await sql.query(CLEAR_CONTAINING, [kinds, asStored(text)]);
    },
    forget: async (before, kind) => {
      const text =
        "DELETE FROM job WHERE ended < $1 AND ($2::text IS NULL OR kind = $2) RETURNING id";
      return (await sql.query(text, [before, kind ?? null])).rows.length;
    },
  };
}
