// Says why a queued run waits (concept/data-stack.md#runs), for every command that answers with a
// run: starting a load or a check, and reading a check or a run.
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import type { LoadRun } from "./runner.ts";
import type { Runs } from "../dagster/run-reader.ts";

/** Dagster's runs, or not_set_up where there is no Dagster. */
export function runsOf(context: Context): Runs {
  if (context.runs === undefined) {
    throw new CommandError("not_set_up", "Runs aren't set up here. Set DIPPER_DAGSTER_URL.");
  }
  return context.runs;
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
