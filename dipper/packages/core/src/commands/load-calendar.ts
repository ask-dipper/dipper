// One review covers one commit, regardless of how many schedules it affects.
// Keep the repo lock through verification and (if necessary) recovery. A second
// editor must not observe a partially applied batch and build on it.
import type { Static } from "typebox";
import { type ChangeFile, withRepoChange } from "../model/change-repo.ts";
import { defineCommand, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import {
  ApplyCalendar,
  CalendarApplied,
  CalendarPreview,
  CalendarRequest,
} from "../loads/calendar.ts";
import { calendarPlan, RESTORE, settled, type Planned } from "../loads/calendar-plan.ts";
import { CLIENT_YAML } from "../loads/client-yaml.ts";
import { readClientYaml } from "../loads/current.ts";
import { loadsOf } from "../loads/guard.ts";
import { headCommit } from "../repo/git.ts";
import { FOR_DEVELOPERS } from "./roles.ts";

export const loadSchedulePreview = defineCommand({
  name: "load.schedule.preview",
  description:
    "Previews a batch of load schedule changes without writing anything: how often loads run, the time of day, custom windows, pauses, skips, shifts, dependencies or undo. For developers. Use load.list for names, allowed cadences and editable calendars. Give changes with load, schedule and one edit each. A tab that shares its connection's schedule gets its own, and the other tabs keep theirs. A calendar replaces all its custom settings; keep existing holds and exceptions unless asked to remove them. Give undo: latest instead of changes to reverse the last batch.",
  guidance:
    "Show the current and proposed times, the next starts with their time zone, and every warning before asking for confirmation. Apply the same request with this version using load.schedule.apply.",
  input: CalendarRequest,
  output: CalendarPreview,
  effects: "read",
  ...FOR_DEVELOPERS,
  run: async (input, context) => ({
    result: (await calendarPlan(context, input, await readClientYaml(context))).preview,
  }),
});

function reason(error: unknown): string {
  return error instanceof CommandError
    ? error.message
    : "The load service did not confirm the change.";
}

async function verify(context: Context, plans: Planned[], restore: boolean): Promise<string[]> {
  const runner = loadsOf(context);
  const failures: string[] = [];
  for (const location of new Set(plans.map((plan) => plan.load.location))) {
    const targets = plans.filter((plan) => plan.load.location === location);
    try {
      const status = await runner.reload(
        { location, settled: (loads) => settled(targets, loads, restore) },
        restore ? undefined : context.signal,
      );
      if (!status.ok) {
        failures.push(`${location}: ${status.reason}`);
      }
    } catch (error) {
      failures.push(`${location}: ${reason(error)}`);
    }
  }
  return failures;
}

async function prepare(input: Static<typeof ApplyCalendar>, context: Context) {
  const before = await readClientYaml(context);
  const proposed = await calendarPlan(context, input, before);
  if (proposed.preview.version !== input.version) {
    throw new CommandError(
      "conflict",
      "The schedules or upcoming starts changed. Preview again before applying.",
    );
  }
  const deadline = Math.min(...proposed.plans.map(({ skipAt }) => skipAt ?? Infinity));
  // Leave a full minute for Dagster to reload. Even then, verify before the tick.
  if (deadline <= context.now().getTime() + 60_000) {
    throw new CommandError(
      "conflict",
      "The start is too close to skip reliably. Allow more than a minute to reload. Check Data health for a run in progress.",
    );
  }
  return { ...proposed, before, deadline };
}

type Prepared = Awaited<ReturnType<typeof prepare>>;

/** Puts client.yaml back after a failed check, and says what is confirmed. */
async function putBack(
  context: Context,
  change: ChangeFile,
  plan: Prepared,
  commit: string | undefined,
): Promise<string> {
  if (plan.text === plan.before) {
    return "client.yaml already had these settings.";
  }
  try {
    await change(CLIENT_YAML, (current) => {
      if (current !== plan.text) {
        throw new CommandError("conflict", "Another edit to client.yaml must be kept.");
      }
      return {
        text: plan.before,
        message: RESTORE + (commit ?? ""),
        requireClean: true,
        result: undefined,
      };
    });
  } catch (error) {
    return `The batch may be partially applied. Could not restore client.yaml. ${reason(error)}`;
  }
  const errors = await verify(context, plan.plans, true);
  const status = errors.length
    ? `Dagster recovery is unconfirmed: ${errors.join("; ")}`
    : "Dagster confirmed the original schedules.";
  return `Restored client.yaml. ${status}`;
}

/** Whether nothing is left to do. A saved change may still not have reached Dagster. */
function alreadyApplied({ text, before, plans }: Prepared): boolean {
  const loads = plans.map(({ load }) => load);
  return text === before && settled(plans, loads, false);
}

async function apply(input: Static<typeof ApplyCalendar>, context: Context) {
  return withRepoChange(context, async (change, held) => {
    const plan = await prepare(input, context);
    await change(CLIENT_YAML, (current) => {
      if (current !== plan.before) {
        throw new CommandError("conflict", "client.yaml changed. Preview the schedules again.");
      }
      return { text: plan.text, message: plan.message, requireClean: true, result: undefined };
    });
    if (alreadyApplied(plan)) {
      return { changed: [] };
    }
    const saved = plan.text !== plan.before && held.gitRoot;
    const commit = saved ? await headCommit(context.repoDir) : undefined;
    const failures = await verify(context, plan.plans, false);
    if (context.now().getTime() >= plan.deadline) {
      failures.push(
        "A start passed before verification. The load may have started. Check its run history.",
      );
    }
    if (failures.length) {
      const restored = await putBack(context, change, plan, commit);
      throw new CommandError(
        "upstream",
        `Could not verify the entire batch. ${failures.join("; ")} ${restored}`,
      );
    }
    return {
      changed: plan.plans.map((item) => item.schedule.name),
      ...(commit === undefined ? {} : { commit }),
    };
  });
}

export const loadScheduleApply = defineCommand({
  name: "load.schedule.apply",
  description:
    "Applies the exact developer-reviewed load.schedule.preview request and version in one commit, verifies each schedule and restores the old settings on failure. Does not start or cancel runs or change schedule switches.",
  input: ApplyCalendar,
  output: CalendarApplied,
  effects: "write",
  ...FOR_DEVELOPERS,
  run: async (input, context) => ({ result: await apply(input, context) }),
});
