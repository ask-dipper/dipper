// Says why a queued run waits (concept/data-stack.md#runs), for every command that answers with a
// run: starting a load or a check, and reading a check or a run.
import { Value } from "typebox/value";
import type { Context } from "../command.ts";
import { CommandError, ifRefused, required } from "../errors.ts";
import type { HistoryLoad } from "./history.ts";
import { EndStatus, type LoadRun } from "./run.ts";
import type { OneRun, Runs } from "./run-reader.ts";
import { namedTitleOf } from "./shown.ts";

/** Dagster's runs, or not_set_up where there is no Dagster. */
export function runsOf(context: Context): Runs {
  return required(context.runs, "Runs aren't set up here. Set DIPPER_DAGSTER_URL.");
}

function found(run: OneRun | undefined, id: string): OneRun {
  if (run === undefined) {
    throw new CommandError("not_found", `Dagster has no run ${id}. run.list gives the runs' ids.`);
  }
  return run;
}

export async function readRun(context: Context, id: string): Promise<OneRun> {
  const run = found(await runsOf(context).get(id, context.signal), id);
  // Two connections can both claim a job. The run is still read, under the job's own name.
  const title = await namedTitleOf(context, run.job).catch(ifRefused(undefined, "conflict"));
  return withWaiting(context, title === undefined ? run : { ...run, title });
}

/** A history load is still in flight while its runs are canceling. */
export function runEnded(
  run: Pick<LoadRun | HistoryLoad, "status">,
): run is { readonly status: EndStatus } {
  return Value.Check(EndStatus, run.status);
}

const POLL_MS = 2_000;

/** Polls status and reads reports and the queue only for the run it returns. */
export async function waitForRun(
  context: Context,
  id: string,
  seconds: number,
): Promise<OneRun & { ended: boolean }> {
  const { peek } = runsOf(context);
  const until = Date.now() + seconds * 1000;
  for (;;) {
    const seen = found(await peek(id, context.signal), id);
    if (context.signal?.aborted === true) {
      return { ...seen, ended: runEnded(seen) };
    }
    const remaining = until - Date.now();
    if (runEnded(seen) || remaining <= 0) {
      const run = await readRun(context, id);
      return { ...run, ended: runEnded(run) };
    }
    await pause(Math.min(POLL_MS, remaining), context.signal);
  }
}

/**
 * The run, with why it waits while it is queued behind others. A run Dagster is about to start,
 * or one it no longer lists as in flight, comes back as it was.
 */
export async function withWaiting<R extends LoadRun>(context: Context, run: R): Promise<R> {
  if (run.status !== "queued" || context.runs === undefined) {
    return run;
  }
  const { runs } = await context.runs.active(context.signal);
  const waiting = runs.find((each) => each.id === run.id)?.waiting;
  return waiting === undefined ? run : { ...run, waiting };
}

/** Resolves after `ms`, or at once when the caller stops waiting. */
export async function pause(ms: number, signal: AbortSignal | undefined): Promise<void> {
  if (signal?.aborted === true) {
    return;
  }
  await new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal?.addEventListener("abort", finish, { once: true });
  });
}
