// One review covers one commit, regardless of how many schedules it affects.
// Keep the repo lock through verification and (if necessary) recovery. A second
// editor must not observe a partially applied batch and build on it.
import type { Static } from "typebox";
import { withRepoChange } from "../change-repo.ts";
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
import { git, headCommit } from "../repo/git.ts";

export const loadSchedulePreview = defineCommand({
  name: "load.schedule.preview",
  description:
    "Previews a batch of load schedule changes, pauses, skips, shifts, dependencies or undo without writing anything. For developers. Use load.list for names and editable calendars. Give changes with load, schedule and one edit each. A calendar replaces all its custom settings; keep existing holds and exceptions unless asked to remove them. Give undo: latest instead of changes to reverse the last batch.",
  guidance:
    "Show the current and proposed times, the next starts with their time zone, and every warning before asking for confirmation. Apply the same request with this version using load.schedule.apply.",
  input: CalendarRequest,
  output: CalendarPreview,
  effects: "read",
  mcp: "developer",
  role: "developer",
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

async function requireClean(context: Context, gitRoot: boolean): Promise<void> {
  const check = ["--no-optional-locks", "status", "--porcelain", "--", CLIENT_YAML];
  if (gitRoot && (await git(context.repoDir, check))) {
    throw new CommandError(
      "conflict",
      "client.yaml has uncommitted changes. Save them separately, then preview again.",
    );
  }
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

async function apply(input: Static<typeof ApplyCalendar>, context: Context) {
  return withRepoChange(context, async (change, held) => {
    const plan = await prepare(input, context);
    // An editor outside Dipper can change the index or file during the Dagster read.
    await requireClean(context, held.gitRoot);
    await change(CLIENT_YAML, (current) => {
      if (current !== plan.before) {
        throw new CommandError("conflict", "client.yaml changed. Preview the schedules again.");
      }
      return { text: plan.text, message: plan.message, result: undefined };
    });
    if (plan.text === plan.before) {
      return { changed: [] };
    }
    const commit = held.gitRoot ? await headCommit(context.repoDir) : undefined;
    const failures = await verify(context, plan.plans, false);
    if (context.now().getTime() >= plan.deadline) {
      failures.push(
        "A start passed before verification. The load may have started. Check its run history.",
      );
    }
    if (!failures.length) {
      return {
        changed: plan.plans.map((item) => item.schedule.name),
        ...(commit === undefined ? {} : { commit }),
      };
    }
    const problem = `Could not verify the entire batch. ${failures.join("; ")}`;
    try {
      await requireClean(context, held.gitRoot);
      await change(CLIENT_YAML, (current) => {
        if (current !== plan.text) {
          throw new CommandError("conflict", "Another edit to client.yaml must be kept.");
        }
        return {
          text: plan.before,
          message: RESTORE + (commit ?? ""),
          result: undefined,
        };
      });
    } catch (error) {
      throw new CommandError(
        "upstream",
        `${problem} The batch may be partially applied. Could not restore client.yaml. ${reason(error)}`,
      );
    }
    const errors = await verify(context, plan.plans, true);
    const status = errors.length
      ? `Dagster recovery is unconfirmed: ${errors.join("; ")}`
      : "Dagster confirmed the original schedules.";
    throw new CommandError("upstream", `${problem} Restored client.yaml. ${status}`);
  });
}

export const loadScheduleApply = defineCommand({
  name: "load.schedule.apply",
  description:
    "Applies the exact developer-reviewed load.schedule.preview request and version in one commit, verifies each schedule and restores the old settings on failure. Does not start or cancel runs or change schedule switches.",
  input: ApplyCalendar,
  output: CalendarApplied,
  effects: "write",
  mcp: "developer",
  role: "developer",
  run: async (input, context) => ({ result: await apply(input, context) }),
});
