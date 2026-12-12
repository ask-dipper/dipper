// What every load command checks first: that Dagster is set up (concept/data-stack.md#loading).
// Who may change a load is each command's own role: developers.
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import type { LoadHistories } from "./history.ts";
import type { Load, LoadRunner, LoadSchedule } from "./runner.ts";

const notSetUp = () =>
  new CommandError("not_set_up", "Loads aren't set up here. Set DIPPER_DAGSTER_URL.");

/** The stack's loads, or not_set_up where there is no Dagster. */
export function loadsOf(context: Context): LoadRunner {
  if (context.loads === undefined) {
    throw notSetUp();
  }
  return context.loads;
}

/** The loads' history loads, or not_set_up where there is no Dagster. */
export function historiesOf(context: Context): LoadHistories {
  if (context.histories === undefined) {
    throw notSetUp();
  }
  return context.histories;
}

/** A load and one of its schedules, by name, refused with the names there are when missing. */
export async function namedSchedule(
  context: Context,
  { load, schedule }: { readonly load: string; readonly schedule: string },
): Promise<{ readonly found: Load; readonly named: LoadSchedule }> {
  const found = (await loadsOf(context).list(context.signal, load)).find(
    (each) => each.name === load,
  );
  if (found === undefined) {
    throw new CommandError("not_found", `There is no load named ${load}.`);
  }
  const named = found.schedules.find((each) => each.name === schedule);
  if (named === undefined) {
    const names = found.schedules.map((each) => each.name).join(", ");
    throw new CommandError(
      "not_found",
      `${load} has no schedule named ${schedule}. Its schedules are ${names || "none"}.`,
    );
  }
  return { found, named };
}

/** Finds the cron after a reload, optionally waiting for the cadence metadata too. */
export function cronIn(
  loads: readonly Load[],
  load: string,
  schedule: string,
  { withCadence = false }: { readonly withCadence?: boolean } = {},
): string | undefined {
  const found = loads
    .find((each) => each.name === load)
    ?.schedules.find((each) => each.name === schedule);
  return withCadence && found?.cadence === undefined ? undefined : found?.cron;
}
