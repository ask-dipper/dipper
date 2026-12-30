// One request's SQL over rows (concept/datasets.md#derived-datasets). However many derived
// datasets a request reads, their runs take turns in one locked-down DuckDB at a time, and share
// one time limit, so a request holds at most one database's memory and threads, and its SQL runs
// for at most the limit. Waiting for a turn uses up none of it.
import type { QueryResult } from "../cube/schema.ts";
import { runSqlOver, sqlLimitMs, type SqlCaller, type SqlRun } from "./run-sql.ts";
import { sqlTime } from "./sql-time.ts";

export type RunSql = (run: SqlRun) => Promise<QueryResult>;

export interface Turns {
  readonly limitMs?: number;
  /** Milliseconds from some fixed point. */
  readonly clock?: () => number;
  readonly runner?: typeof runSqlOver;
}

/** Runs one request's SQL one run at a time, the runs together stopping after the limit. */
export function sqlTurns(
  caller: SqlCaller,
  { limitMs = sqlLimitMs(caller), clock, runner = runSqlOver }: Turns = {},
): RunSql {
  const time = sqlTime(limitMs, clock);
  let last: Promise<unknown> = Promise.resolve();
  return async (run) => {
    const turn = last.then(async () => {
      time.check();
      return runner({ ...run, time }, caller);
    });
    // The next run waits for this one, whether it worked or not; its caller hears how it ended.
    last = turn.then(
      () => undefined,
      () => undefined,
    );
    return turn;
  };
}
