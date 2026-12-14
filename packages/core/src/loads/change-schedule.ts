// A cadence or time change reloads just the load that owns the schedule. On refusal, restore
// the previous cron and, for a tab that inherited its schedule, remove the new override.
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { runsAt } from "../sources/schedule-observation.ts";
import { hasCustomTiming } from "./calendar.ts";
import { scheduleSettings, withoutScheduleBlock } from "./client-yaml.ts";
import { changeLoadConfiguration } from "./configuration.ts";
import { findLoad, loadsOf } from "./guard.ts";
import type { Load, LoadSchedule } from "./runner.ts";

interface Plan {
  readonly before: string | undefined;
  readonly found: Load;
  readonly named: LoadSchedule;
  readonly change: { readonly from?: string; readonly to: string };
}

type Edit = {
  /** The refresh setting tells us whether this schedule inherits from its connection. */
  readonly cadenceSetting: string;
  readonly write: (text: string | undefined, hasOwn: boolean) => string;
  readonly undo: (text: string | undefined) => string | undefined;
} & ({ readonly kind: "cadence" } | { readonly kind: "time"; readonly cron: string });

/** Verify the requested preset, not just any change in the cron. */
function reloadChecks({ found, named, change }: Plan, edit: Edit, now: Date) {
  function current(loads: readonly Load[]) {
    const schedule = loads
      .find((each) => each.name === found.name)
      ?.schedules.find((each) => each.name === named.name);
    if (hasCustomTiming(schedule?.calendar?.value, now.getTime())) {
      return undefined;
    }
    return edit.kind === "cadence" && schedule?.cadence === undefined ? undefined : schedule?.cron;
  }
  return {
    applied: (loads: readonly Load[]) => {
      const cron = current(loads);
      return edit.kind === "time"
        ? cron === edit.cron
        : cron !== undefined && runsAt(change.to, cron);
    },
    restored: (loads: readonly Load[]) => current(loads) === named.cron,
  };
}

/** Commit the edit, verify the schedule and return the load Dagster saw. */
export async function changeSchedule(context: Context, plan: Plan, edit: Edit): Promise<Load> {
  const { found, change } = plan;
  const { name, location } = found;
  const { applied, restored } = reloadChecks(plan, edit, context.now());
  const from = change.from ?? "the time Pipelines picks";
  const when = edit.kind === "time" ? `at ${change.to}` : change.to.replaceAll("_", " ");
  const verified = await changeLoadConfiguration(
    context,
    (before) => {
      if (before !== plan.before) {
        throw new CommandError(
          "conflict",
          "The schedule settings changed while saving. Review the current schedule and try again.",
        );
      }
      const hasOwn = scheduleSettings(before).scalar(edit.cadenceSetting) !== undefined;
      return {
        text: edit.write(before, hasOwn),
        message: `Run ${name} ${when}`,
        result: {
          undo: (now) => (hasOwn ? edit.undo(now) : withoutScheduleBlock(now, edit.cadenceSetting)),
          message: `Put back ${name} at ${from.replaceAll("_", " ")}`,
          reload: async (runner) =>
            runner.reload({ location, only: name, settled: restored }, context.signal),
          restored: `Dipper put back ${from} in client.yaml.`,
        },
      };
    },
    async (runner) => {
      const outcome = await runner.reload(
        { location, only: name, settled: applied },
        context.signal,
      );
      return outcome.ok ? { result: outcome.load } : outcome;
    },
    `Dagster couldn't load ${name} at ${change.to}`,
  );
  return verified ?? (await findLoad(loadsOf(context), name, context.signal)) ?? found;
}
