// Match the refresh cron Dipper Connectors emits, including its per-job minute offset.
// Only schedules carrying a cadence setting are refresh schedules (not lookback schedules).
import { minutesBetween } from "../loads/cadence.ts";
import type { Load } from "../loads/runner.ts";

const EXPRESSIONS: Readonly<Record<string, RegExp>> = {
  daily: /^\d+ \d+ \* \* \*$/u,
  weekly: /^\d+ \d+ \* \* [0-6]$/u,
  hourly: /^\d+ \* \* \* \*$/u,
};

/** Whether a cron line is the one Dipper Connectors emits for the cadence. */
export function runsAt(cadence: string, cron: string): boolean {
  const minutes = minutesBetween(cadence);
  const expression =
    minutes === undefined
      ? EXPRESSIONS[cadence]
      : new RegExp(`^(?:\\*|\\d+-59)/${String(minutes)} \\* \\* \\* \\*$`, "u");
  return expression?.test(cron) === true;
}

function refresh(load: Load | undefined) {
  return load?.schedules.find((schedule) => schedule.cadence !== undefined);
}

export function scheduleObservation(
  before: readonly Load[],
  targets: readonly string[],
  cadence: string,
): {
  matches: (listed: readonly Load[], applied: boolean) => boolean;
  scheduled: (listed: readonly Load[]) => Load | undefined;
} {
  const prior = new Map(before.map((load) => [load.name, load]));
  return {
    matches: (listed: readonly Load[], applied: boolean) =>
      targets.every((name) => {
        const now = listed.find((load) => load.name === name);
        const schedule = refresh(now);
        if (applied) {
          return schedule !== undefined && runsAt(cadence, schedule.cron);
        }
        const original = prior.get(name);
        const previous = refresh(original);
        return (
          (now === undefined) === (original === undefined) &&
          schedule?.name === previous?.name &&
          schedule?.cron === previous?.cron
        );
      }),
    scheduled: (listed: readonly Load[]) => listed.find((load) => targets.includes(load.name)),
  };
}
