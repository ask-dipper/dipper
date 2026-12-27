// Each schedule's cadence and time of day as client.yaml in the client repo gives them now, beside
// where Dagster says they are set (concept/data-stack.md#changing-how-often-a-load-runs).
import type { Context } from "../command.ts";
import { repoText } from "../repo/files.ts";
import type { Load, LoadSchedule } from "./runner.ts";
import { calendarPath } from "./calendar-file.ts";
import { CLIENT_YAML, type ScheduleSettings } from "./client-yaml.ts";

/** client.yaml as it is in the client repo, or undefined when it has none. */
export async function readClientYaml(
  context: Pick<Context, "repoDir">,
): Promise<string | undefined> {
  return repoText(context.repoDir, CLIENT_YAML);
}

function editable(job: string, schedule: LoadSchedule, settings: ScheduleSettings): LoadSchedule {
  if (!schedule.calendar || calendarPath(job, schedule, settings) !== undefined) {
    return schedule;
  }
  const { calendar: _, ...external } = schedule;
  return external;
}

export function withCurrent(load: Load, settings: ScheduleSettings): Load {
  const schedules = load.schedules.map((raw) => {
    const schedule = editable(load.name, raw, settings);
    const { cadence } = schedule;
    if (cadence === undefined) {
      const at = settings.time(schedule.timeSetting);
      return at === undefined ? schedule : { ...schedule, at };
    }
    const current = settings.cadence(cadence.setting);
    if (current === undefined) {
      return schedule;
    }
    const at = settings.time(cadence.timeSetting);
    return { ...schedule, cadence: { ...cadence, current, ...(at === undefined ? {} : { at }) } };
  });
  return { ...load, schedules };
}
