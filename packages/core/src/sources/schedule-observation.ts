// Match the refresh cron Pipelines emits, including its per-job minute offset.
// Only schedules carrying a cadence setting are refresh schedules (not lookback schedules).
import type { Load } from "../loads/runner.ts";

const EXPRESSIONS: Readonly<Record<string, RegExp>> = {
  daily: /^\d+ \d+ \* \* \*$/u,
  weekly: /^\d+ \d+ \* \* [0-6]$/u,
  hourly: /^\d+ \* \* \* \*$/u,
  every_5_minutes: /^(?:\*|\d+-59)\/5 \* \* \* \*$/u,
  every_15_minutes: /^(?:\*|\d+-59)\/15 \* \* \* \*$/u,
};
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
          return schedule !== undefined && EXPRESSIONS[cadence]?.test(schedule.cron) === true;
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
