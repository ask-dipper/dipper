// What every load command checks first: that Dagster is set up (concept/data-stack.md#loading).
// Who may change a load is each command's own role: developers.
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { hasCustomTiming } from "./calendar.ts";
import { calendarPath, readCalendar } from "./calendar-file.ts";
import { scheduleSettings, type ScheduleSettings } from "./client-yaml.ts";
import { mustChangeSchedule } from "./connection-allows.ts";
import { readClientYaml } from "./current.ts";
import type { Drops } from "./drop-runner.ts";
import type { LoadHistories } from "./history.ts";
import { listableLoads } from "./listable.ts";
import { loadsShown } from "./shown.ts";
import type { Load, LoadRunner, LoadSchedule } from "./runner.ts";

/** Tags sent to Dagster for a run started by a person. */
export function actor(context: Context): Record<string, string> {
  return { "dipper/started-by": context.person.email, "dipper/surface": context.surface.name };
}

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

type TrimJobs = Required<Pick<Drops, "startTrim" | "trimBuild" | "trimRevisions">>;

/** Offer a trim only when the stack supports the whole operation, including its reporting build. */
export function trimJobSupport({ drops }: Context): TrimJobs | { reason: string } {
  const { startTrim, trimBuild, trimRevisions } = drops ?? {};
  if (startTrim === undefined || trimBuild === undefined || trimRevisions === undefined) {
    return { reason: "Connect to a Pipelines stack that supports history trimming." };
  }
  return { startTrim, trimBuild, trimRevisions };
}

/** A command that needs these jobs refuses with the same reason the history view shows. */
export function trimJobsOf(context: Context): TrimJobs {
  const support = trimJobSupport(context);
  if ("reason" in support) {
    throw new CommandError("not_set_up", support.reason);
  }
  return support;
}

/** Use the same source origins and inclusion rule for discovery, single jobs and batches. */
export async function listedLoads(context: Context, only?: string): Promise<Load[]> {
  const runner = loadsOf(context);
  const loads =
    only === undefined
      ? await runner.list(context.signal)
      : await runner.list(context.signal, only);
  return listableLoads(await loadsShown(context, loads));
}

/** A runner may return other jobs even when asked for one. */
export async function findLoad(context: Context, name: string): Promise<Load | undefined> {
  return (await listedLoads(context, name)).find((load) => load.name === name);
}

export async function namedLoad(context: Context, name: string): Promise<Load> {
  const found = await findLoad(context, name);
  if (found === undefined) {
    throw new CommandError(
      "not_found",
      `There is no load named ${name}. load.list gives the loads' names.`,
    );
  }
  return found;
}

/** The dataset the load writes, as Dagster names it. */
export async function datasetOf(context: Context, load: string): Promise<string> {
  const found = await namedLoad(context, load);
  if (found.dataset === undefined) {
    throw new CommandError(
      "not_set_up",
      `Dagster doesn't say which dataset ${load} writes, so there is nothing to look at. Upgrade Pipelines to a version that names it.`,
    );
  }
  return found.dataset;
}

/** A preset must not look successful when the calendar still controls the clock. */
function requirePreset(
  job: string,
  schedule: LoadSchedule,
  current: ScheduleSettings,
  now: Date,
): void {
  const path = calendarPath(job, schedule, current);
  const local =
    current.text !== undefined && path !== undefined ? readCalendar(current.text, path) : undefined;
  if (
    hasCustomTiming(schedule.calendar?.value, now.getTime()) ||
    hasCustomTiming(local, now.getTime())
  ) {
    throw new CommandError(
      "invalid_input",
      "This schedule uses custom timing. Use load.schedule.preview to change its calendar or reset it before choosing a preset.",
    );
  }
}

/** A load and one of its schedules, by name, refused with the names there are when missing. */
export async function namedSchedule(
  context: Context,
  { load, schedule }: { readonly load: string; readonly schedule: string },
): Promise<{ found: Load; named: LoadSchedule; current: ScheduleSettings }> {
  const found = await namedLoad(context, load);
  const named = found.schedules.find((each) => each.name === schedule);
  if (named === undefined) {
    const names = found.schedules.map((each) => each.name).join(", ");
    throw new CommandError(
      "not_found",
      `${load} has no schedule named ${schedule}. Its schedules are ${names || "none"}.`,
    );
  }
  mustChangeSchedule(named);
  const current = scheduleSettings(await readClientYaml(context));
  requirePreset(load, named, current, context.now());
  return { found, named, current };
}
