// A request is a set of exact calls with independently reproducible previews. There is
// deliberately no general-purpose "run as somebody else" command.
import { createHash } from "node:crypto";
import { Value } from "typebox/value";
import type { Person } from "../access/access.ts";
import { findApp } from "../apps/files.ts";
import { mayRun, resultOf, type Commands, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { findHub } from "../hubs/files.ts";
import { canonical } from "../json.ts";
import { HistoryPreview } from "../loads/history.ts";
import { namedLoad } from "../loads/guard.ts";
import type { LoadSchedule } from "../loads/runner.ts";
import type { InboxCall, InboxRequest, Proposal } from "./content.ts";

const verbs: Record<InboxCall["command"], string> = {
  "load.start": "Start a load",
  "load.history.start": "Load past days",
  "load.schedule": "Change a load schedule",
  "pin.add": "Pin to your Home",
  "pin.remove": "Unpin from your Home",
};

function definition({ lastRun, nextRunAt, usualSeconds, ...schedule }: LoadSchedule) {
  return schedule;
}

function scheduleLabel(schedules: LoadSchedule[], name: unknown) {
  if (typeof name !== "string") {
    return undefined;
  }
  const schedule = schedules.find((s) => s.name === name);
  if (!schedule) {
    throw new CommandError("not_found", "That schedule no longer exists.");
  }
  const { title, when, timeZone, on, cron } = schedule;
  return [title, when, cron, timeZone, on ? "on" : "off"].filter(Boolean).join(" · ");
}

async function loadTarget(context: Context, name: string, schedule: unknown) {
  const { lastRun, nextRunAt, usualSeconds, schedules, ...load } = await namedLoad(context, name);
  return {
    label: [load.title, load.location, load.dataset, scheduleLabel(schedules, schedule)]
      .filter(Boolean)
      .join(" · "),
    identity: { ...load, schedules: schedules.map(definition) },
  };
}

async function targetOf(context: Context, { input }: InboxCall) {
  if (typeof input["load"] === "string") {
    return loadTarget(context, input["load"], input["schedule"]);
  }
  if (typeof input["app"] === "string") {
    const app = await findApp(context, input["app"]);
    return { label: app.title, identity: app };
  }
  if (typeof input["hub"] === "string") {
    const { hub } = await findHub(context, input["hub"]);
    return { label: hub.title, identity: hub };
  }
  throw new CommandError("invalid_input", "This call has no target Dipper can check.");
}

export function eligible(commands: Commands, calls: readonly InboxCall[], person: Person): boolean {
  return calls.every(({ command }) => {
    const spec = commands.find(command);
    return spec !== undefined && mayRun(person, spec);
  });
}

async function history(context: Context, commands: Commands, call: InboxCall) {
  const preview = resultOf(await commands.run("load.history.preview", call.input, context));
  if (!Value.Check(HistoryPreview, preview)) {
    throw new CommandError("upstream", "Could not check the days to load.");
  }
  if (preview.blockedBy !== undefined) {
    throw new CommandError(
      "conflict",
      "A history load is already in progress. Wait until it finishes.",
    );
  }
  const { from, to, days, runs, perRun, approximate, again, skipped } = preview;
  const count = (n: number, unit: string) => `${String(n)} ${unit}${n === 1 ? "" : "s"}`;
  const detail = [
    `${from} through ${to}`,
    `${approximate ? "at least " : ""}${count(days, "day")} in ${count(runs, "run")} (up to ${count(perRun, "day")} each)`,
    again === undefined ? undefined : `${String(again)} already loaded will be reloaded`,
    skipped === undefined ? undefined : `${String(skipped)} already loaded will be skipped`,
    "Scheduled refreshes wait until it finishes.",
  ]
    .filter(Boolean)
    .join(" · ");
  return { call: { ...call, input: { ...call.input, from, to } }, detail };
}

async function describe(context: Context, commands: Commands, call: InboxCall) {
  const { command, input } = call;
  const spec = commands.find(command);
  if (!spec || spec.effects !== "write" || !Value.Check(spec.input, input)) {
    throw new CommandError("invalid_input", `Check the input to ${command} with command.describe.`);
  }
  const { label, identity } = await targetOf(context, call);
  const bound =
    command === "load.history.start"
      ? await history(context, commands, call)
      : { call, detail: undefined };
  const description = [
    `${verbs[command]} · ${label}`,
    bound.detail,
    `${command} ${canonical(bound.call.input)}`,
  ]
    .filter(Boolean)
    .join("\n");
  const fingerprint = createHash("sha256")
    .update(canonical({ description, identity }))
    .digest("hex");
  return { description, call: bound.call, fingerprint };
}

export async function review(
  context: Context,
  commands: Commands,
  proposal: Proposal,
  approver: Person,
): Promise<InboxRequest> {
  const { to, investigation, commands: calls } = proposal;
  if ((investigation === undefined) === (calls === undefined)) {
    throw new CommandError("invalid_input", "Ask for specific commands or an investigation.");
  }
  if (!eligible(commands, calls ?? [], approver)) {
    throw new CommandError(
      "forbidden",
      "The person named can't run every command. Choose someone with access.",
    );
  }
  if (investigation !== undefined) {
    return {
      to,
      investigation,
      description: `Start a private investigation\n${investigation}`,
      target: "investigation",
      state: "pending",
    };
  }
  const described = await Promise.all(
    (calls ?? []).map(async (call) => describe(context, commands, call)),
  );
  const target = described.map((item) => item.fingerprint).join(".");
  const description = described.map((item) => item.description).join("\n\n");
  return {
    to,
    commands: described.map((item) => item.call),
    description,
    target,
    state: "pending",
  };
}

/** Pin previews include the title of an app or hub. Recheck that the current reader can open it. */
export async function canReadTargets(context: Context, request: InboxRequest): Promise<boolean> {
  try {
    for (const call of request.commands ?? []) {
      if (call.command === "pin.add" || call.command === "pin.remove") {
        await targetOf(context, call);
      }
    }
    return true;
  } catch {
    return false;
  }
}
