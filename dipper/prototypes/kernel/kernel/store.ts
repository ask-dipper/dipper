// Where runs, things, people and permissions are kept.
import type { Sql } from "./db.ts";
import type { Child, Past, Person, Run, State, Thing } from "./types.ts";

export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS person (id text PRIMARY KEY, name text NOT NULL, can jsonb NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS thing (
     kind text, name text, version int, body jsonb NOT NULL, by text NOT NULL, basis int,
     published boolean NOT NULL DEFAULT false, at timestamptz NOT NULL,
     PRIMARY KEY (kind, name, version))`,
  `CREATE TABLE IF NOT EXISTS run (
     id text PRIMARY KEY, task text NOT NULL, input jsonb NOT NULL,
     person text NOT NULL, via text NOT NULL, origin text, parent text REFERENCES run, step text,
     state text NOT NULL, due timestamptz, question jsonb, yes text, memo jsonb, result jsonb, error text,
     tries int NOT NULL DEFAULT 0, began boolean NOT NULL DEFAULT false, poked boolean NOT NULL DEFAULT false,
     holder text, lease timestamptz,
     agreed text, no text, because text, facts jsonb, once text, touches jsonb, acted timestamptz, created timestamptz NOT NULL, ended timestamptz, seq bigserial,
     UNIQUE (parent, step))`,
  `CREATE INDEX IF NOT EXISTS run_due ON run (due) WHERE state IN ('ready', 'waiting')`,
  `CREATE INDEX IF NOT EXISTS run_lease ON run (lease) WHERE state = 'running'`,
  `CREATE INDEX IF NOT EXISTS run_acted ON run (task, acted) WHERE acted IS NOT NULL`,
  // A yes given ahead: this person, for this thing, this task and this target.
  `CREATE TABLE IF NOT EXISTS permission (
     person text, origin text, task text, target text, at timestamptz NOT NULL,
     PRIMARY KEY (person, origin, task, target))`,
];

export const ENDED: ReadonlySet<State> = new Set(["done", "failed", "unknown", "stopped"]);
/** Postgres can't keep a zero byte in text, and undefined is no JSON at all. */
export const json = (value: unknown): string =>
  JSON.stringify(value ?? null, (_key, each: unknown) =>
    typeof each === "string" ? each.replaceAll("\0", "") : each,
  );

export async function runOf(sql: Sql, id: string): Promise<Run | undefined> {
  const [row] = await sql.query("SELECT * FROM run WHERE id = $1", [id]);
  return row as unknown as Run | undefined;
}

export async function childrenOf(sql: Sql, id: string): Promise<Child[]> {
  return (await sql.query(
    `SELECT id, step, state, error, ended IS NULL AND EXISTS (
       WITH RECURSIVE family AS (SELECT id, question FROM run each WHERE each.id = run.id
         UNION ALL SELECT each.id, each.question FROM run each JOIN family ON each.parent = family.id)
       SELECT 1 FROM family WHERE question IS NOT NULL) AS asking
     FROM run WHERE parent = $1 ORDER BY seq`, [id],
  )) as unknown as Child[];
}

export interface NewRun {
  readonly id: string;
  readonly task: string;
  readonly input: unknown;
  readonly person: string;
  readonly via: Run["via"];
  readonly origin: string | null;
  readonly parent?: string;
  readonly step?: string;
}

/** Whether it was new. The same id, or the same step of the same parent, is only kept once. */
export async function add(sql: Sql, run: NewRun, now: Date): Promise<boolean> {
  const rows = await sql.query(
    `INSERT INTO run (id, task, input, person, via, origin, parent, step, state, due, created)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'ready',$9,$9) ON CONFLICT DO NOTHING RETURNING id`,
    [run.id, run.task, json(run.input), run.person, run.via, run.origin, run.parent ?? null, run.step ?? null, now],
  );
  return rows.length > 0;
}

/** Wakes a run because one it started ended, or something new came in. One that is busy looks again when it next waits. */
export async function wake(sql: Sql, id: string, now: Date): Promise<void> {
  await sql.query(
    `UPDATE run SET poked = true, due = CASE WHEN state = 'waiting' AND question IS NULL THEN $2 ELSE due END
     WHERE id = $1 AND state IN ('waiting', 'running', 'ready')`,
    [id, now],
  );
}

export async function person(sql: Sql, id: string): Promise<Person | undefined> {
  const [row] = await sql.query("SELECT * FROM person WHERE id = $1", [id]);
  return row as unknown as Person | undefined;
}

export async function savePerson(sql: Sql, { id, name, can }: Person): Promise<void> {
  await sql.query(
    "INSERT INTO person VALUES ($1,$2,$3) ON CONFLICT (id) DO UPDATE SET name = $2, can = $3",
    [id, name, json(can)],
  );
}

/** One version, or the published one. */
export async function thing(sql: Sql, kind: string, name: string, version?: number): Promise<Thing | undefined> {
  const [row] = await sql.query(
    `SELECT * FROM thing WHERE kind = $1 AND name = $2 AND ${version === undefined ? "published" : "version = $3"}
     ORDER BY version DESC LIMIT 1`,
    version === undefined ? [kind, name] : [kind, name, version],
  );
  return row as unknown as Thing | undefined;
}

export async function things(sql: Sql, kind: string): Promise<Thing[]> {
  return (await sql.query(
    "SELECT DISTINCT ON (name) * FROM thing WHERE kind = $1 ORDER BY name, version DESC", [kind],
  )) as unknown as Thing[];
}

export async function past(sql: Sql, task: string, since: Date): Promise<Past[]> {
  return (await sql.query(
    "SELECT id, state, facts, agreed, no, created, acted, ended FROM run WHERE task = $1 AND created > $2 ORDER BY seq DESC", [task, since],
  )) as unknown as Past[];
}

// A change counts from the moment it begins. One that failed is known not to have happened.
const COUNTS = "acted IS NOT NULL AND state <> 'failed'";

export async function total(
  sql: Sql, task: string, fact: string, since: Date, except: string, [per, is]: readonly [string | null, unknown],
): Promise<number> {
  const [row] = await sql.query(
    `SELECT coalesce(sum((facts->>$2)::numeric), 0)::float8 AS total FROM run
     WHERE task = $1 AND acted > $3 AND id <> $4 AND ${COUNTS} AND ($5::text IS NULL OR facts->>$5 = $6)`,
    [task, fact, since, except, per, String(is)],
  );
  return Number(row?.["total"]);
}

export async function doneOnce(sql: Sql, task: string, once: string, except: string): Promise<boolean> {
  const rows = await sql.query(
    `SELECT 1 FROM run WHERE task = $1 AND once = $2 AND id <> $3 AND ${COUNTS} LIMIT 1`, [task, once, except],
  );
  return rows.length > 0;
}

/** Whether a change to any of these is under way. */
export async function busy(sql: Sql, touches: readonly string[], except: string): Promise<boolean> {
  const rows = await sql.query(
    "SELECT 1 FROM run WHERE state = 'running' AND began AND id <> $1 AND touches ?| $2::text[] LIMIT 1", [except, [...touches]],
  );
  return rows.length > 0;
}
