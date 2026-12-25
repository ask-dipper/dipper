// Reads and changes routine records with the caller's ownership, timing, and delivery rules.
import { randomUUID } from "node:crypto";
import type { Commands, Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { recipient, workspace } from "../inbox/access.ts";
import { kept } from "../kept.ts";
import { parseCron, parseInstant } from "../schedule/cron.ts";
import { personKey } from "../access/person.ts";
import { callerOf, openWork } from "../tasks/open.ts";
import { forgetFrom } from "../kernel/runs.ts";
import { needsOf, needsWords, refuseUnpermitted } from "./calls.ts";
import { addRoutineGrant, grantTargetOf } from "./grants.ts";
import { originOf } from "./history.ts";
import type {
  Routine,
  RoutineCreateInput,
  RoutineGrant,
  RoutineUpdateInput,
  StoredRoutine,
} from "./schema.ts";
import { nextRoutineRevision, type RoutineSettings, type RoutineStore } from "./store.ts";
import {
  asksInChat,
  checkActiveLimit,
  oneOffDelivery,
  resolveCreateConversation,
  type ValidatedContent,
  validateContent,
  validateFutureInstant,
  validateTask,
  validateTiming,
} from "./validate.ts";

export const routinesOf = (context: Context): RoutineStore =>
  kept(context.routines, "Routines are");

/** Reads a routine as its owner or an admin. Other people see it as missing. */
export async function foundRoutine(context: Context, id: string): Promise<Routine> {
  const routine = await routinesOf(context).get(id);
  if (
    routine === undefined ||
    !(routine.owner === personKey(context.person.email) || context.person.admin)
  ) {
    throw new CommandError("not_found", `There is no routine ${id}.`);
  }
  return routine;
}

export async function ownedRoutine(context: Context, id: string, doing: string): Promise<Routine> {
  const routine = await foundRoutine(context, id);
  if (routine.owner !== personKey(context.person.email)) {
    throw new CommandError("forbidden", `Only a routine's owner can ${doing}.`);
  }
  return routine;
}

function updatedInputs(
  existing: Routine,
  changes: {
    readonly skill?: string | null | undefined;
    readonly skillInputs?: Readonly<Record<string, string>> | undefined;
  },
): Readonly<Record<string, string>> | undefined {
  if (changes.skillInputs !== undefined) {
    return changes.skillInputs;
  }
  if (changes.skill === null) {
    return {};
  }
  if (changes.skill !== undefined && changes.skill !== existing.skill) {
    return {};
  }
  return existing.skillInputs;
}

async function messageSenders(context: Context, names: string[] | undefined) {
  if (!names) {
    return {};
  }
  const access = await workspace(context);
  const senders = Array.from(new Set(names.map((name) => recipient(access, name))));
  if (senders.includes(personKey(context.person.email))) {
    throw new CommandError(
      "invalid_input",
      "Choose coworkers whose messages will start this routine.",
    );
  }
  return { senders };
}

/** The alert that starts it, which must be its owner's own. */
async function startingAlert(context: Context, id: string | undefined) {
  if (id === undefined) {
    return {};
  }
  const alert = await kept(context.alerts, "Alerts are").get(id);
  if (alert?.owner !== personKey(context.person.email)) {
    throw new CommandError("not_found", `You have no alert ${id}.`);
  }
  return { alert: id };
}

/** One that a message or an alert starts keeps no times. */
function eventTiming(existing: Routine, changes: Omit<RoutineUpdateInput, "id">) {
  const { senders, alert, schedule, runAt } = changes;
  const given = [senders, alert, schedule, runAt].filter((each) => each !== undefined);
  if (existing.kind !== "recurring" || given.length > 1) {
    throw new CommandError(
      "invalid_input",
      "Use senders or alert, one of them, on a recurring routine in place of a schedule.",
    );
  }
  return { schedule: null, runAt: null, delivery: changes.delivery ?? existing.delivery };
}

type Timing = Pick<RoutineSettings, "schedule" | "runAt" | "delivery" | "senders" | "alert">;

/** A new schedule takes the place of whatever started it before. */
function recurringTiming(existing: Routine, changes: Omit<RoutineUpdateInput, "id">): Timing {
  if (changes.runAt !== undefined) {
    throw new CommandError("invalid_input", "A recurring routine uses schedule, not runAt.");
  }
  const delivery = changes.delivery ?? existing.delivery;
  if (changes.schedule !== undefined) {
    const schedule = parseCron(changes.schedule).source;
    return { schedule, runAt: null, delivery, senders: null, alert: null };
  }
  const { schedule, senders = null, alert = null } = existing;
  return { schedule, runAt: null, delivery, senders, alert };
}

function updatedTiming(
  existing: Routine,
  changes: Omit<RoutineUpdateInput, "id">,
  now: Date,
): Timing {
  if (changes.senders !== undefined || changes.alert !== undefined) {
    return { ...eventTiming(existing, changes), senders: null, alert: null };
  }
  if (existing.kind === "recurring") {
    return recurringTiming(existing, changes);
  }
  if (changes.schedule !== undefined) {
    throw new CommandError("invalid_input", "A one-off routine uses runAt, not schedule.");
  }
  const runAt =
    changes.runAt === undefined ? existing.runAt : validateFutureInstant(changes.runAt, now);
  return { schedule: null, runAt, delivery: oneOffDelivery(changes.delivery ?? existing.delivery) };
}

const changedRoutine = (): CommandError =>
  new CommandError(
    "conflict",
    "This routine changed while you were editing it. Read it again and retry.",
  );

/** The routine as the store now has it after an edit, or a conflict when the edit wasn't written. */
async function reread(store: RoutineStore, written: boolean, changed: Routine): Promise<Routine> {
  if (!written) {
    throw changedRoutine();
  }
  return (await store.get(changed.id)) ?? changed;
}

export async function updateRoutine(
  context: Context,
  commands: Commands,
  { id, ...changes }: RoutineUpdateInput,
): Promise<Routine> {
  const existing = await ownedRoutine(context, id, "change it");
  if (existing.state === "completed") {
    throw new CommandError("invalid_input", "A completed one-off routine cannot be changed.");
  }
  const now = context.now();
  const timing = updatedTiming(existing, changes, now);
  const content = await updatedContent(context, commands, existing, {
    ...changes,
    senders: changes.senders ?? timing.senders ?? null,
  });
  const settings: RoutineSettings = {
    name: (changes.name ?? existing.name).trim(),
    ...timing,
    ...(await messageSenders(context, changes.senders)),
    ...(await startingAlert(context, changes.alert)),
    ...content,
    updatedAt: nextRoutineRevision(existing.updatedAt, now),
  };
  const store = routinesOf(context);
  const written = await store.setSettings(id, settings, existing.updatedAt);
  return reread(store, written, { ...existing, ...settings });
}

/** Whose messages start it, or nothing for one that a time starts. */
interface Senders {
  readonly senders: string[] | null;
}

/** What it runs after the edit. One that runs a task never becomes one with a chat, or the reverse. */
async function updatedContent(
  context: Context,
  commands: Commands,
  existing: Routine,
  changes: Pick<RoutineUpdateInput, "prompt" | "skill" | "skillInputs" | "task"> & Senders,
): Promise<ValidatedContent> {
  const { prompt, skill, task = existing.task } = changes;
  if (existing.task || changes.task) {
    if (!existing.task || asksInChat(changes)) {
      throw new CommandError(
        "invalid_input",
        "A routine runs either a task or a prompt or skill in a chat. Make a new one to change which.",
      );
    }
    return validateTask(context, commands, {
      ...{ task, kind: existing.kind, senders: changes.senders },
    });
  }
  return validateContent(
    context,
    {
      prompt: prompt === undefined ? existing.prompt : prompt,
      skill: skill === undefined ? existing.skill : skill,
      skillInputs: updatedInputs(existing, changes),
    },
    existing.skill,
  );
}

async function setRoutineState(
  context: Context,
  existing: Routine,
  state: "active" | "paused",
): Promise<Routine> {
  const change = {
    state,
    pausedReason: null,
    updatedAt: nextRoutineRevision(existing.updatedAt, context.now()),
  };
  const store = routinesOf(context);
  const written = await store.setState(existing.id, change, existing.updatedAt);
  return reread(store, written, { ...existing, ...change });
}

/** Its conversation, when it runs in one. */
async function createdIn(
  context: Context,
  { task, name, conversation }: RoutineCreateInput,
  kind: Routine["kind"],
): Promise<string | null> {
  if (task === undefined) {
    return resolveCreateConversation(context, { kind, name: name.trim(), conversation });
  }
  if (conversation !== undefined) {
    throw new CommandError("invalid_input", "A routine that runs a task has no conversation.");
  }
  return null;
}

export async function createRoutine(
  context: Context,
  commands: Commands,
  input: RoutineCreateInput,
): Promise<Routine> {
  const owner = personKey(context.person.email);
  await checkActiveLimit(context, owner, input);
  const now = context.now();
  const timing = validateTiming(input, now);
  const trigger = {
    ...(await messageSenders(context, input.senders)),
    ...(await startingAlert(context, input.alert)),
  };
  const content = await (input.task === undefined
    ? validateContent(context, input)
    : validateTask(context, commands, { ...input, ...timing, ...trigger }));
  const conversation = await createdIn(context, input, timing.kind);
  const needs = needsOf({ ...content, grants: [] });
  const at = now.toISOString();
  const routine: StoredRoutine = {
    id: randomUUID(),
    owner,
    name: input.name.trim(),
    ...timing,
    ...trigger,
    ...content,
    conversation,
    grants: [],
    state: needs === undefined ? "active" : "paused",
    pausedReason: needs === undefined ? null : needsWords(needs),
    createdAt: at,
    updatedAt: at,
  };
  await routinesOf(context).create(routine);
  return { ...routine, lastRun: null, spendUsd: 0 };
}

export async function pauseRoutine(context: Context, id: string): Promise<Routine> {
  const existing = await foundRoutine(context, id);
  if (existing.state === "completed") {
    throw new CommandError("invalid_input", "A completed one-off routine cannot be paused.");
  }
  return setRoutineState(context, existing, "paused");
}

export async function resumeRoutine(context: Context, id: string): Promise<Routine> {
  const existing = await ownedRoutine(context, id, "turn it back on");
  if (existing.state === "completed") {
    throw new CommandError("invalid_input", "A completed one-off routine cannot be resumed.");
  }
  if (
    existing.kind === "one_off" &&
    (existing.runAt === null || parseInstant(existing.runAt).getTime() <= context.now().getTime())
  ) {
    throw new CommandError(
      "invalid_input",
      "Update runAt to a time in the future before resuming this one-off routine.",
    );
  }
  refuseUnpermitted(existing);
  if (existing.state !== "active") {
    await checkActiveLimit(context, existing.owner, existing);
  }
  return setRoutineState(context, existing, "active");
}

export async function removeRoutine(context: Context, id: string): Promise<{ id: string }> {
  await foundRoutine(context, id);
  // Its runs hold what the agent told its owner, so their words go with it.
  await forgetFrom(openWork(context, []), callerOf(context), originOf(id));
  await routinesOf(context).remove(id);
  return { id };
}

/** What a standing permission covers: a command, and the one thing it may be run on. */
type NewGrant = Pick<RoutineGrant, "command" | "target" | "label">;

/**
 * Saves a standing permission on the owner's recurring routine. One it already has changes nothing,
 * and neither does a routine that is gone or isn't theirs.
 */
export async function saveRoutineGrant(
  store: RoutineStore,
  { id, owner }: { readonly id: string; readonly owner: string },
  { command, target, label }: NewGrant,
  now: Date,
): Promise<void> {
  const grant = { id: randomUUID(), command, target, label, grantedAt: now.toISOString() };
  for (let attempt = 0; attempt < 3; attempt++) {
    const routine = await store.get(id);
    if (routine === undefined || routine.owner !== owner || routine.kind !== "recurring") {
      return;
    }
    const grants = addRoutineGrant(routine.grants, grant);
    if (grants.length === routine.grants.length) {
      return;
    }
    if (await store.setGrants(id, grants, routine.grants, grant.grantedAt)) {
      return;
    }
  }
  throw changedRoutine();
}

/** Lets the caller's own recurring routine make one kind of call on one target without asking. */
export async function grantRoutine(
  context: Context,
  {
    id,
    command,
    input,
  }: { readonly id: string; readonly command: string; readonly input: unknown },
): Promise<Routine> {
  const existing = await ownedRoutine(context, id, "add permissions to it");
  if (existing.kind !== "recurring") {
    throw new CommandError("invalid_input", "Only a recurring routine holds permissions.");
  }
  const target = grantTargetOf(command, input);
  if (target === undefined) {
    throw new CommandError(
      "invalid_input",
      `A routine can't have standing permission for this ${command} call. It asks each time, or the input doesn't name what it changes.`,
    );
  }
  const store = routinesOf(context);
  await saveRoutineGrant(store, existing, { command, ...target }, context.now());
  return (await store.get(id)) ?? existing;
}

export async function revokeRoutineGrant(
  context: Context,
  id: string,
  grantId: string,
): Promise<Routine> {
  const existing = await ownedRoutine(context, id, "revoke its permissions");
  if (!existing.grants.some((grant) => grant.id === grantId)) {
    throw new CommandError(
      "not_found",
      `There is no permission grant ${grantId} on routine ${id}.`,
    );
  }
  const grants = existing.grants.filter((grant) => grant.id !== grantId);
  const store = routinesOf(context);
  const at = context.now();
  const written = await store.setGrants(id, grants, existing.grants, at.toISOString());
  return reread(store, written, {
    ...existing,
    grants,
    updatedAt: nextRoutineRevision(existing.updatedAt, at),
  });
}
