// What the connected Dagster lets Dipper do beyond starting a load (concept/data-stack.md#who-runs-the-stack).
// Dagster reports it on each schedule, run and history load, and Dipper keeps only a refusal. The
// commands and connection-refusal.ts refuse with these words.
import { CommandError } from "../errors.ts";
import type { HistoryLoad } from "./history.ts";
import type { OneRun } from "./run-reader.ts";
import type { Load, LoadSchedule } from "./runner.ts";

const START_ONLY = "Change it where that Dagster is run, or ask whoever runs it to allow it.";

/** Refuses a change to a schedule the connection keeps to itself: its switch and its timing. */
export function mustChangeSchedule({ name, switchable }: LoadSchedule): void {
  if (switchable === false) {
    throw new CommandError(
      "forbidden",
      `The connected Dagster doesn't let Dipper change ${name}. ${START_ONLY}`,
    );
  }
}

/** The same, for a schedule named on a load. A name the load doesn't have is left to the caller. */
export function mustChangeNamed(load: Load, schedule: string): void {
  const found = load.schedules.find(({ name }) => name === schedule);
  if (found !== undefined) {
    mustChangeSchedule(found);
  }
}

export function mustCancelRun({ job, cancelable }: OneRun): void {
  if (cancelable === false) {
    throw new CommandError(
      "forbidden",
      `The connected Dagster doesn't let Dipper cancel runs of ${job}. Let the run end, or ask whoever runs that Dagster to cancel it.`,
    );
  }
}

export function mustCancelHistory({ id, cancelable }: HistoryLoad): void {
  if (cancelable === false) {
    throw new CommandError(
      "forbidden",
      `The connected Dagster doesn't let Dipper stop history load ${id}. Let it end, or ask whoever runs that Dagster to stop it.`,
    );
  }
}
