// What Dipper sees of each load and run. DBOS keeps its own tables for the work itself.
import { Pool, type PoolClient } from "pg";

export const DATABASE = {
  host: "postgres",
  user: "dagster",
  database: "dagster",
  password: process.env.DAGSTER_POSTGRES_PASSWORD,
  connectionTimeoutMillis: 8000,
};
export const pool = new Pool({ ...DATABASE, max: 5 });
// An idle connection the database dropped. The next query opens another.
pool.on("error", () => undefined);

export type State = "queued" | "running" | "succeeded" | "failed" | "canceled";

/** What a running run does: waits for its turn, loads, or has its build going. */
export type Stage = "waiting" | "loading" | "building";

export interface Run {
  readonly id: string;
  readonly source: string;
  readonly origin: "manual" | "schedule" | "history";
  readonly actor: string | null;
  readonly batch: string | null;
  readonly first_day: string | null;
  readonly last_day: string | null;
  /** The weekly run of what is too slow to read every day, instead of the refresh. */
  readonly audit: boolean;
  /** Whether a build follows. Of a history load's runs, only the last has one. */
  readonly builds: boolean;
  readonly enqueued: Date;
  readonly started: Date | null;
  readonly finished: Date | null;
  readonly state: State;
  readonly reason: string | null;
  readonly build_id: string | null;
  readonly revoked: boolean;
  /** From here on only the warehouse can say whether a cancel won. */
  readonly publishing: boolean;
  /** Past the point where a cancel could still win. */
  readonly committed: boolean;
  /** Its days are in the warehouse and in the load record. */
  readonly recorded: boolean;
}

/** A run with every stage it has been in, oldest first. */
export interface StagedRun extends Run {
  readonly stages: readonly { readonly stage: Stage; readonly at: string; readonly why: string | null }[];
}

export interface Settings {
  readonly enabled: boolean;
  readonly due: Date | null;
  readonly cron: string;
  readonly zone: string;
  /** The first day of its history, or null for a load that reads its tables whole. */
  readonly first: string | null;
  /** The API limit it shares with other loads. */
  readonly budget: string | null;
  readonly per_run: number;
  readonly seconds: number;
}

/** The weekly audit of a load that has one. On from the start, it waits while the refresh is off. */
export interface Audit {
  readonly enabled: boolean;
  readonly due: Date;
  readonly cron: string;
  readonly seconds: number;
}

export async function setup(): Promise<void> {
  await pool.query(`
    create schema if not exists load_worker;
    create table if not exists load_worker.loads(
      source text primary key, enabled boolean not null default false, due timestamptz,
      cron text not null, zone text not null, first text, per_run int not null,
      seconds int not null);
    create table if not exists load_worker.audits(
      source text primary key references load_worker.loads, enabled boolean not null default true,
      due timestamptz not null, cron text not null, seconds int not null);
    create table if not exists load_worker.runs(
      id text primary key, source text not null, origin text not null, actor text, batch text,
      first_day text, last_day text, builds boolean not null,
      enqueued timestamptz not null default now(), started timestamptz, finished timestamptz,
      state text not null default 'queued', reason text, build_id text,
      build_asked boolean not null default false,
      revoked boolean not null default false, publishing boolean not null default false,
      committed boolean not null default false,
      recorded boolean not null default false);
    create index if not exists runs_recent on load_worker.runs(source, enqueued desc);
    create table if not exists load_worker.logs(
      seq bigserial primary key, run text not null, at timestamptz not null default now(),
      level text not null default 'INFO', message text not null);
    alter table load_worker.runs add column if not exists publishing boolean not null default false;
    alter table load_worker.runs add column if not exists audit boolean not null default false;
    alter table load_worker.loads add column if not exists budget text;
    alter table load_worker.loads alter column first drop not null;
    create index if not exists logs_run on load_worker.logs(run, seq desc);
    create table if not exists load_worker.progress(
      seq bigserial primary key, run text not null, at timestamptz not null,
      stage text not null, why text);
    create index if not exists progress_run on load_worker.progress(run, seq);
    create table if not exists load_worker.stages(
      name text primary key, source text not null, run text not null);`);
}

export async function rows<T>(sql: string, args: unknown[] = []): Promise<T[]> {
  return (await pool.query(sql, args)).rows as T[];
}

/** Whether the change applied: false when its `where` no longer held. */
export async function changed(sql: string, args: unknown[] = []): Promise<boolean> {
  return ((await pool.query(sql, args)).rowCount ?? 0) > 0;
}

export async function together<T>(work: (c: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  // The query that was going fails too, which is where this is handled.
  const ignore = () => undefined;
  client.on("error", ignore);
  try {
    await client.query("begin");
    const result = await work(client);
    await client.query("commit");
    client.off("error", ignore);
    client.release();
    return result;
  } catch (error) {
    // Closing the connection rolls back, even when the database can't be reached.
    client.release(true);
    throw error;
  }
}

/** Never fails the work it describes: a line lost to an outage is only a line. */
export function note(run: string, message: string, level: "INFO" | "ERROR" = "INFO"): void {
  pool
    .query("insert into load_worker.logs(run,message,level) values($1,$2,$3)", [
      run,
      message,
      level,
    ])
    .catch(() => undefined);
}

let marking: Promise<unknown> = Promise.resolve();

/** Says what a run does from now on. In order, and like a log line never fails the work. */
export function mark(run: string, stage: Stage, why: string | null = null): void {
  const at = new Date();
  marking = marking
    .then(async () =>
      pool.query(
        `insert into load_worker.progress(run,at,stage,why)
         select $1::text,$2::timestamptz,$3::text,$4::text
         where not exists (
           select 1 from (select stage,why from load_worker.progress
             where run=$1 order by seq desc limit 1) now
           where now.stage=$3 and now.why is not distinct from $4)`,
        [run, at, stage, why],
      ),
    )
    .catch(() => console.error(`${run} couldn't record that it is ${stage}`));
}

/** Runs that match, each with its stages. `rest` starts at `where` and calls the runs `r`. */
export async function staged(rest: string, args: unknown[]): Promise<StagedRun[]> {
  return rows<StagedRun>(
    `select r.*, coalesce((select json_agg(json_build_object('stage',stage,'at',at,'why',why)
       order by seq) from load_worker.progress p where p.run=r.id), '[]') stages
     from load_worker.runs r ${rest}`,
    args,
  );
}

export async function getRun(id: string): Promise<Run | undefined> {
  return (await rows<Run>("select * from load_worker.runs where id=$1", [id]))[0];
}

export async function getSettings(source: string): Promise<Settings> {
  const [found] = await rows<Settings>("select * from load_worker.loads where source=$1", [
    source,
  ]);
  if (found === undefined) throw new Error(`${source} has no settings`);
  return found;
}

export async function getAudit(source: string): Promise<Audit | undefined> {
  return (await rows<Audit>("select * from load_worker.audits where source=$1", [source]))[0];
}
