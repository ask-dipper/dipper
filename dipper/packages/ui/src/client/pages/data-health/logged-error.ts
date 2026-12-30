// Why a run failed when Dagster gives no reason with the run itself, such as a run it couldn't
// start: the last error in the run's log, which only developers may read
// (concept/data-stack.md#runs).
import type { OneRun, RunLog } from "@dipper/core/browser";

export interface LoggedRuns {
  readonly getRun: (id: string) => Promise<OneRun>;
  readonly runLog: (id: string) => Promise<RunLog>;
}

/** Dagster's own last line on a failed run, which often only says that it failed. */
const SUMMARY = "RunFailure";

/** The last error the log holds, and Dagster's summary only when it holds no other. */
function lastError({ events }: RunLog): string | undefined {
  const errors = events.filter(({ level }) => level === "ERROR" || level === "CRITICAL");
  return (errors.findLast(({ kind }) => kind !== SUMMARY) ?? errors.at(-1))?.message;
}

/**
 * Reads a run, with its log's last error for a failed one that has no reason. A log that can't be
 * read leaves the run as it is, since the rest of it still holds.
 */
export const withLoggedError =
  ({ getRun, runLog }: LoggedRuns): LoggedRuns["getRun"] =>
  async (id) => {
    const run = await getRun(id);
    if (run.status !== "failed" || run.reason !== undefined) {
      return run;
    }
    const reason = await runLog(id).then(lastError, () => undefined);
    return reason === undefined ? run : { ...run, reason };
  };
