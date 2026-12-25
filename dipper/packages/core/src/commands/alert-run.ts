// alert.run (concept/alerts.md#schedule): runs one alert for real now, as its owner, and keeps the
// run. alert.preview is the one that saves and sends nothing.
import Type from "typebox";
import { hasRole } from "../access/access.ts";
import { personOf } from "../access/person.ts";
import { AlertRun, type Alert, type AlertRunNow } from "../alerts/schema.ts";
import { defineCommand, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { alertsOf, owned } from "./alerts.ts";
import { callerOf } from "../tasks/open.ts";
import { scheduleOf } from "./schedule.ts";

/** The alert, for its owner or a developer, who sees none of what its check finds. */
async function runnable(context: Context, id: string): Promise<Alert> {
  const alert = hasRole(context.person, "developer") ? await alertsOf(context).get(id) : undefined;
  return alert ?? owned(context, id, "run it, or a developer");
}

/** Why a message that was due didn't go out, or null. */
async function unsent(
  context: Context,
  channel: Alert["channel"],
  { run, message }: AlertRunNow,
): Promise<string | null> {
  if (!message || run?.sent === true) {
    return null;
  }
  // Only a true check is told again: a message that it cleared or failed goes out once or never.
  const again = run?.outcome === "true" ? " The alert tries again the next time it is true." : "";
  if (channel !== "email") {
    return `The alert couldn't be delivered.${again}`;
  }
  const { email } = await scheduleOf(context).status();
  if (!email) {
    return "This Dipper has no email set up, so nothing was sent. stack.config names the settings.";
  }
  return `The email couldn't be sent.${again}`;
}

/** The run as the person may see it: only its owner sees what the check read. */
async function shownTo(context: Context, alert: Alert, ran: AlertRunNow) {
  const mine = alert.owner === personOf(context);
  if (ran.run === undefined) {
    const why = mine ? ran.stopped : undefined;
    return { ran: null, problem: why ?? "The alert can't run as its owner. They can see why." };
  }
  const seen = mine ? ran.run : { ...ran.run, row: null, error: null };
  return { ran: seen, problem: await unsent(context, alert.channel, ran) };
}

export const alertRun = defineCommand({
  name: "alert.run",
  description:
    "Runs one alert now, for its owner or a developer: checks current data as its owner, keeps the run, and tells the owner on the chosen channels if the check is true, even if they were already told. It works on a paused alert too, and leaves it paused. To see what a check finds without keeping or sending anything, use alert.preview.",
  example: { id: "5f0c1c1e-8f0b-4f5e-9a53-0d3c1a0f7b11" },
  input: Type.Object({ id: Type.String() }, { additionalProperties: false }),
  output: Type.Object({
    id: Type.String(),
    ran: Type.Union([AlertRun, Type.Null()], {
      description:
        "The run as alert.runs lists it. Its row and error are left out for anyone but the owner. Null when the check couldn't run as its owner.",
    }),
    problem: Type.Union([Type.String(), Type.Null()], {
      description:
        "Why a message that was due wasn't sent, or why the alert can't run and is paused.",
    }),
  }),
  effects: "write",
  mcp: "analyst",
  role: "viewer",
  run: async ({ id }, context) => {
    const alert = await runnable(context, id);
    const ran = await scheduleOf(context).runAlert(alert, callerOf(context));
    if (ran === "running") {
      throw new CommandError("conflict", "The alert is running now. alert.runs shows its result.");
    }
    return { result: { id, ...(await shownTo(context, alert, ran)) } };
  },
});
