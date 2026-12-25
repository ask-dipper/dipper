// The work Dipper starts by itself (concept/hosting.md#work-that-starts-by-itself): how each
// scheduled pass is doing, and making one now. The web server's timers make the same passes.
import Type from "typebox";
import type { AlertRunner } from "../alerts/schema.ts";
import { defineCommand, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { kept } from "../kept.ts";
import { PassName, PassResult, ScheduleStatus, type Schedule } from "../schedule/passes.ts";
import { NOTHING } from "../strict.ts";

/** Who runs the stack: developers, and admins whatever their role. */
const OPERATORS = { role: "developer", orAdmin: true, mcp: "developer" } as const;

export const scheduleOf = (context: Context): Schedule & AlertRunner =>
  kept(context.schedule, "Alerts and Dipper's schedules are");

export const scheduleStatus = defineCommand({
  name: "schedule.status",
  description:
    "Shows the work Dipper starts by itself, for developers and admins: when each pass over alerts, routines, summaries, the Home mirror, trim builds, usage, and old runs last started and ended, its last error, and when it is next due, with whether alerts can email and an AI model is set.",
  guidance:
    "Use when someone asks why an alert, a routine, or a summary didn't run, or whether Dipper is running its schedules. A pass marked late means no web server is making it.",
  input: NOTHING,
  output: ScheduleStatus,
  effects: "read",
  ...OPERATORS,
  run: async (_input, context) => ({ result: await scheduleOf(context).status() }),
});

export const scheduleRun = defineCommand({
  name: "schedule.run",
  description:
    "Makes one of Dipper's scheduled passes now, for developers and admins, without waiting for the web server's timer. A pass does only what is due, so running it twice does nothing more. To run one alert or routine whatever its schedule, use alert.run or routine.run.",
  guidance:
    "Use when no web server is running, or right after fixing what made a pass fail. routines, summaries, and home_mirror need the running web server.",
  example: { pass: "alerts" },
  input: Type.Object({ pass: PassName }, { additionalProperties: false }),
  output: PassResult,
  effects: "write",
  ...OPERATORS,
  run: async ({ pass }, context) => {
    const made = await scheduleOf(context).run(pass);
    if (made === "running") {
      throw new CommandError(
        "conflict",
        `The ${pass} pass is running now. Read schedule.status to see it end.`,
      );
    }
    return { result: made };
  },
});
