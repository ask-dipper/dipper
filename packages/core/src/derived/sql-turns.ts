// One request's SQL over rows (concept/datasets.md#derived-datasets). However many derived
// datasets a request reads, their runs take turns in one locked-down DuckDB at a time, and share
// one time limit, so a request holds at most one database's memory and threads, for at most the
// limit.
import type { QueryResult } from "../cube/schema.ts";
import { runSqlOver, TIME_LIMIT_MS, tooSlow, type SqlRun } from "./run-sql.ts";

export type RunSql = (run: SqlRun) => Promise<QueryResult>;

export interface Turns {
  readonly limitMs?: number;
  /** Milliseconds from some fixed point. */
  readonly clock?: () => number;
  readonly runner?: RunSql;
}

/** Runs one request's SQL one run at a time, the runs together stopping after the limit. */
export function sqlTurns({
  limitMs = TIME_LIMIT_MS,
  clock = () => performance.now(),
  runner = runSqlOver,
}: Turns = {}): RunSql {
  const end = clock() + limitMs;
  let last: Promise<unknown> = Promise.resolve();
  return async (run) => {
    const turn = last.then(async () => {
      const left = end - clock();
      if (left <= 0) {
        throw tooSlow(limitMs);
      }
      return runner({ ...run, timeLimitMs: limitMs, timeLeftMs: left });
    });
    // The next run waits for this one, whether it worked or not; its caller hears how it ended.
    last = turn.then(
      () => undefined,
      () => undefined,
    );
    return turn;
  };
}
