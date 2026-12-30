// A request is a set of exact calls with independently reproducible previews. There is
// deliberately no general-purpose "run as somebody else" command.
import { createHash } from "node:crypto";
import { counted } from "@dipper/contracts";
import Type from "typebox";
import { Value } from "typebox/value";
import type { Person } from "../access/access.ts";
import { findApp } from "../apps/files.ts";
import type { Commands, Context } from "../command.ts";
import { mayRun, resultOf } from "../calls/command.ts";
import { exactCall } from "../calls/exact-call.ts";
import { CommandError, required } from "../errors.ts";
import { findHub } from "../hubs/files.ts";
import { canonical } from "../json.ts";
import { HistoryPreview } from "../loads/history.ts";
import { namedLoad } from "../loads/guard.ts";
import type { LoadSchedule } from "../loads/runner.ts";
import { actionOf, type InboxCall, type InboxRequest, type Proposal } from "./content.ts";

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
  const { title, when, timeZone, on } = schedule;
  return [title, when, timeZone, `${on ? "on" : "off"} now`].filter(Boolean).join(" · ");
}

async function loadTarget(context: Context, name: string, schedule: unknown) {
  const { lastRun, nextRunAt, usualSeconds, schedules, ...load } = await namedLoad(context, name);
  // Only the schedule the call names. An earlier call in the same request may switch another one.
  const named = schedules.filter(({ name: each }) => each === schedule);
  return {
    label: [load.title, scheduleLabel(schedules, schedule)].filter(Boolean).join(" · "),
    notes: [
      `Loads into: ${[load.location, load.dataset].filter(Boolean).join(" · ")}`,
      ...named.map(({ cron }) => `Cron: ${cron}`),
    ],
    identity: { ...load, schedules: named.map(definition) },
  };
}

const SkillPreview = Type.Object({
  replaces: Type.Union([Type.String(), Type.Null()]),
  warnings: Type.Array(Type.String()),
});

/** Checked as its approver, who may publish some skills and not others. */
async function skillTarget(context: Context, commands: Commands, { input }: InboxCall) {
  // Run past the registry, so the approver's activity doesn't show a preview they never asked for.
  const preview = resultOf(
    await required(commands.find("skill.preview"), "skill.preview is missing.").execute(
      input,
      context,
    ),
  );
  if (!Value.Check(SkillPreview, preview)) {
    throw new CommandError("upstream", "Could not check the skill.");
  }
  const { replaces, warnings } = preview;
  return {
    label: `${String(input["skill"])} · ${replaces === null ? "new" : "replaces the current one"}`,
    notes: warnings,
    identity: replaces,
  };
}

async function targetOf(context: Context, { input }: InboxCall) {
  if (typeof input["load"] === "string") {
    return loadTarget(context, input["load"], input["schedule"]);
  }
  if (typeof input["app"] === "string") {
    const app = await findApp(context, input["app"]);
    return { label: app.title, notes: [], identity: app };
  }
  if (typeof input["hub"] === "string") {
    const { hub } = await findHub(context, input["hub"]);
    return { label: hub.title, notes: [], identity: hub };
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
  const detail = [
    `${from} through ${to}`,
    `${approximate ? "at least " : ""}${counted(days, "day")} in ${counted(runs, "run")} (up to ${counted(perRun, "day")} each)`,
    again === undefined ? undefined : `${String(again)} already loaded will be reloaded`,
    skipped === undefined ? undefined : `${String(skipped)} already loaded will be skipped`,
    "Scheduled refreshes wait until it finishes.",
  ]
    .filter(Boolean)
    .join(" · ");
  return { call: { ...call, input: { ...call.input, from, to } }, detail };
}

async function describe(context: Context, commands: Commands, call: InboxCall, approver: Person) {
  const { command, input } = call;
  const spec = commands.find(command);
  if (!spec || spec.effects !== "write" || !Value.Check(spec.input, input)) {
    throw new CommandError("invalid_input", `Check the input to ${command} with command.describe.`);
  }
  const { label, notes, identity } =
    command === "skill.publish"
      ? await skillTarget({ ...context, person: approver }, commands, call)
      : await targetOf(context, call);
  const bound =
    command === "load.history.start"
      ? await history(context, commands, call)
      : { call, detail: undefined };
  const description = [`${actionOf(call)} · ${label}`, bound.detail].filter(Boolean).join("\n");
  const details = [exactCall(command, bound.call.input), ...notes].join("\n");
  const fingerprint = createHash("sha256")
    .update(canonical({ description, details, identity }))
    .digest("hex");
  return { description, details, call: bound.call, fingerprint };
}

export async function review(
  context: Context,
  commands: Commands,
  proposal: Proposal,
  approver: Person,
): Promise<InboxRequest> {
  const { to, commands: calls } = proposal;
  if (!eligible(commands, calls, approver)) {
    throw new CommandError(
      "forbidden",
      "The person named can't run every command. Choose someone with access.",
    );
  }
  const described = await Promise.all(
    calls.map(async (call) => describe(context, commands, call, approver)),
  );
  const target = described.map((item) => item.fingerprint).join(".");
  const description = described.map((item) => item.description).join("\n\n");
  return {
    to,
    commands: described.map((item) => item.call),
    description,
    details: described.map((item) => item.details).join("\n\n"),
    target,
    state: "pending",
  };
}

/** Pin previews include the title of an app or hub. Recheck that the current reader can open it. */
export async function canReadTargets(context: Context, request: InboxRequest): Promise<boolean> {
  try {
    for (const call of request.commands) {
      if (call.command === "pin.add" || call.command === "pin.remove") {
        await targetOf(context, call);
      }
    }
    return true;
  } catch {
    return false;
  }
}
