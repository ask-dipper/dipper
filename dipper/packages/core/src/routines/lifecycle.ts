// Reads and changes routine records with the caller's ownership, timing, and delivery rules.
import { randomUUID } from "node:crypto";
import type { Commands, Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { alertChannel, refuseEmail } from "./email.ts";
import { kept } from "../kept.ts";
import { parseCron, parseInstant } from "../schedule/cron.ts";
import { cronLine } from "../schedule/plain.ts";
import { isRoutineKey, personKey } from "../access/person.ts";
import { callerOf, openWork } from "../tasks/open.ts";
import { forgetFrom } from "../kernel/runs.ts";
import { refuseMoreThanAlerts, refuseOutside } from "./calls.ts";
import { addRoutineGrant, grantTargetOf } from "./grants.ts";
import { nameFrom, validCheck } from "./checks/settings.ts";
import { originOf } from "./history.ts";
import {
  hasRunOnce,
  usesAi,
  type Routine,
  type RoutineCreateInput,
  type RoutineGrant,
  type RoutineUpdateInput,
  type StoredRoutine,
} from "./schema.ts";
import { checkReads } from "./reads.ts";
import { nextRoutineRevision, type RoutineSettings, type RoutineStore } from "./store.ts";
import {
  asksInChat,
  checkActiveLimit,
  NO_WORK,
  oneOffDelivery,
  resolveCreateConversation,
  type ValidatedContent,
  validateContent,
  validateFutureInstant,
  validateTask,
  validateTiming,
} from "./validate.ts";
import { asRoutine, endAccess, keeperOf, onlyOwnSignIns, renameEntry } from "./workspace.ts";

export const routinesOf = (context: Context): RoutineStore =>
  kept(context.routines, "Routines are");

/**
 * Reads a routine as its owner, an admin, or someone who looks after it for the workspace. Other
 * people see it as missing.
 */
export async function foundRoutine(context: Context, id: string): Promise<Routine> {
  return (await lookedUp(context, id)).routine;
}

async function lookedUp(
  context: Context,
  id: string,
): Promise<{ readonly routine: Routine; readonly has: boolean }> {
  const routine = await routinesOf(context).get(id);
  const has = routine !== undefined && (await hasRoutine(context, routine));
  if (routine === undefined || !(has || context.person.admin)) {
    throw new CommandError("not_found", `There is no routine ${id}.`);
  }
  return { routine, has };
}

async function hasRoutine(context: Context, routine: Routine): Promise<boolean> {
  return isRoutineKey(routine.owner)
    ? (await keeperOf(context)).has(routine)
    : routine.owner === personKey(context.person.email);
}

export async function ownedRoutine(context: Context, id: string, doing: string): Promise<Routine> {
  const { routine, has } = await lookedUp(context, id);
  if (!has) {
    throw new CommandError(
      "forbidden",
      routine.workspace
        ? `Only an admin or developer with at least this routine's access can ${doing}.`
        : `Only a routine's owner can ${doing}.`,
    );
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

type Timing = Pick<RoutineSettings, "schedule" | "runAt" | "delivery">;

function recurringTiming(existing: Routine, changes: Omit<RoutineUpdateInput, "id">): Timing {
  const { schedule, runAt, delivery = existing.delivery } = changes;
  if (runAt !== undefined) {
    throw new CommandError("invalid_input", "A recurring routine uses schedule, not runAt.");
  }
  const source = schedule === undefined ? existing.schedule : parseCron(cronLine(schedule)).source;
  return { schedule: source, runAt: null, delivery };
}

function updatedTiming(
  existing: Routine,
  changes: Omit<RoutineUpdateInput, "id">,
  now: Date,
): Timing {
  if (existing.kind === "recurring") {
    return recurringTiming(existing, changes);
  }
  if (changes.check !== undefined) {
    throw new CommandError("invalid_input", "Only a recurring routine can have a check.");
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

/** Refuses an edit this caller may not make from here, or this routine can't take. */
function checkCanChange(
  context: Context,
  found: Routine,
  changes: Omit<RoutineUpdateInput, "id">,
): void {
  refuseMoreThanAlerts(context, found);
  refuseMoreThanAlerts(context, changes);
  if (hasRunOnce(found)) {
    throw new CommandError("invalid_input", "A completed one-off routine cannot be changed.");
  }
  if (found.workspace && changes.check !== undefined) {
    throw new CommandError("invalid_input", "A routine the workspace owns can't have a check.");
  }
}

/** Resolves the routine's delivery channel, defaulting to both for check-only alerts and inbox otherwise. */
function resolvedChannel(
  context: Context,
  requested: StoredRoutine["channel"],
  checkChannel: StoredRoutine["channel"],
  fallback: StoredRoutine["channel"],
  alertOnly: boolean,
): NonNullable<StoredRoutine["channel"]> {
  return requested ?? checkChannel ?? fallback ?? (alertOnly ? alertChannel(context) : "inbox");
}

function syncedChannel(
  context: Context,
  found: Routine,
  rawCheck: StoredRoutine["check"],
  content: ValidatedContent,
  changes: Pick<RoutineUpdateInput, "channel" | "check">,
) {
  const alertOnly = Boolean(rawCheck) && !usesAi(content) && !("task" in content && content.task);
  const channel = resolvedChannel(
    context,
    changes.channel,
    changes.check?.channel,
    found.channel ?? found.check?.channel,
    alertOnly,
  );
  return { channel, check: rawCheck ? { ...rawCheck, channel } : null };
}

export async function updateRoutine(
  context: Context,
  commands: Commands,
  { id, ...changes }: RoutineUpdateInput,
): Promise<Routine> {
  const found = await ownedRoutine(context, id, "change it");
  checkCanChange(context, found, changes);
  refuseEmail(context, changes.channel, changes.check?.channel);
  const now = context.now();
  const timing = updatedTiming(found, changes, now);
  const as = await asRoutine(context, found);
  const rawCheck =
    changes.check === undefined
      ? (found.check ?? null)
      : await validCheck(as, changes.check, found.check);
  const content = await updatedContent(as, commands, { ...found, check: rawCheck }, changes);
  const { channel, check } = syncedChannel(context, found, rawCheck, content, changes);
  if (usesAi(content) && !usesAi(found)) {
    await startAi(context, found);
  }
  await renameEntry(context, found, (changes.name ?? found.name).trim());
  const existing = doesOther(changes) ? await onlyOwnSignIns(context, found) : found;
  const settings: RoutineSettings = {
    name: (changes.name ?? existing.name).trim(),
    ...timing,
    ...content,
    channel,
    check,
    updatedAt: nextRoutineRevision(existing.updatedAt, now),
  };
  const store = routinesOf(context);
  const written = await store.setSettings(id, settings, existing.updatedAt);
  return reread(store, written, { ...existing, ...settings });
}

/** Gives an alert the chat its new prompt or skill runs in. */
async function startAi(context: Context, routine: Routine): Promise<void> {
  if (routine.state === "active") {
    await checkActiveLimit(context, routine.owner, { prompt: "" });
  }
  if (routine.conversation === null) {
    const conversation = await resolveCreateConversation(context, {
      ...{ kind: routine.kind, name: routine.name },
    });
    if (conversation !== null) {
      await routinesOf(context).setConversation(routine.id, conversation);
    }
  }
}

/** Whether the edit changes what the routine does, and not only when or how it reports. */
const doesOther = ({ prompt, skill, skillInputs, task }: Omit<RoutineUpdateInput, "id">): boolean =>
  [prompt, skill, skillInputs, task].some((each) => each !== undefined);

/** What it runs after the edit: a task, a prompt or skill, both (task then AI), or just a check. */
async function updatedContent(
  context: Context,
  commands: Commands,
  existing: Routine,
  changes: Pick<RoutineUpdateInput, "prompt" | "skill" | "skillInputs" | "task">,
): Promise<ValidatedContent> {
  const task = changes.task === undefined ? (existing.task ?? null) : changes.task;
  const asked = {
    prompt: changes.prompt === undefined ? existing.prompt : changes.prompt,
    skill: changes.skill === undefined ? existing.skill : changes.skill,
    skillInputs: updatedInputs(existing, changes),
  };
  if (task !== null) {
    const content = await validateTask(context, commands, { ...asked, task }, existing.skill);
    // One left as it was keeps its other settings open to change, whatever became of its data.
    if (changes.task) {
      await checkReads(context, changes.task);
    }
    return content;
  }
  return existing.check && !asksInChat(asked)
    ? NO_WORK
    : validateContent(context, asked, existing.skill);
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
  input: RoutineCreateInput,
  { kind, name }: Pick<Routine, "kind" | "name">,
): Promise<string | null> {
  const { conversation } = input;
  if (usesAi(input)) {
    return resolveCreateConversation(context, { kind, name, conversation });
  }
  if (conversation !== undefined) {
    throw new CommandError(
      "invalid_input",
      "A routine that runs a task, or is only a check, has no conversation.",
    );
  }
  return null;
}

/** What a new routine runs. */
async function newContent(
  context: Context,
  commands: Commands,
  input: RoutineCreateInput,
): Promise<ValidatedContent> {
  if (input.task) {
    const content = await validateTask(context, commands, input);
    await checkReads(context, input.task);
    return content;
  }
  return input.check !== undefined && !asksInChat(input)
    ? NO_WORK
    : validateContent(context, input);
}

/** The name given, or what its preset checks. */
async function newName(context: Context, { name, check }: RoutineCreateInput): Promise<string> {
  if (name !== undefined) {
    return name.trim();
  }
  if (check?.preset === undefined) {
    throw new CommandError("invalid_input", "Give the routine a name.");
  }
  return nameFrom(context, check.preset);
}

export async function createRoutine(
  context: Context,
  commands: Commands,
  input: RoutineCreateInput,
): Promise<Routine> {
  refuseMoreThanAlerts(context, input);
  refuseEmail(context, input.channel, input.check?.channel);
  const owner = personKey(context.person.email);
  await checkActiveLimit(context, owner, input);
  const now = context.now();
  const timing = validateTiming(input, now);
  const content = await newContent(context, commands, input);
  const name = await newName(context, input);
  const rawCheck = input.check && (await validCheck(context, input.check));
  const alertOnly = rawCheck !== undefined && !usesAi(input) && !input.task;
  const channel = resolvedChannel(
    context,
    input.channel,
    input.check?.channel,
    undefined,
    alertOnly,
  );
  const check = rawCheck && { ...rawCheck, channel };
  const conversation = await createdIn(context, input, { kind: timing.kind, name });
  const at = now.toISOString();
  const routine: StoredRoutine = {
    id: randomUUID(),
    owner,
    name,
    ...timing,
    ...content,
    channel,
    ...(check && { check }),
    conversation,
    grants: [],
    state: "active",
    pausedReason: null,
    createdAt: at,
    updatedAt: at,
  };
  await routinesOf(context).create(routine);
  return { ...routine, lastRun: null, spendUsd: 0 };
}

export async function pauseRoutine(context: Context, id: string): Promise<Routine> {
  const existing = await foundRoutine(context, id);
  refuseMoreThanAlerts(context, existing);
  if (hasRunOnce(existing)) {
    throw new CommandError("invalid_input", "A completed one-off routine cannot be paused.");
  }
  return setRoutineState(context, existing, "paused");
}

/** Refuses a routine that nothing would start again. */
function checkCanResume({ now }: Pick<Context, "now">, existing: Routine): void {
  if (existing.kind === "recurring" && existing.schedule === null) {
    throw new CommandError("invalid_input", "Choose a schedule before resuming this routine.");
  }
  if (hasRunOnce(existing)) {
    throw new CommandError("invalid_input", "A completed one-off routine cannot be resumed.");
  }
  if (
    existing.kind === "one_off" &&
    (existing.runAt === null || parseInstant(existing.runAt).getTime() <= now().getTime())
  ) {
    throw new CommandError(
      "invalid_input",
      "Update runAt to a time in the future before resuming this one-off routine.",
    );
  }
}

export async function resumeRoutine(context: Context, id: string): Promise<Routine> {
  const existing = await ownedRoutine(context, id, "turn it back on");
  refuseMoreThanAlerts(context, existing);
  checkCanResume(context, existing);
  if (existing.task) {
    refuseOutside(context, existing.task);
  }
  if (existing.state !== "active" && !existing.workspace) {
    await checkActiveLimit(context, existing.owner, existing);
  }
  return setRoutineState(context, existing, "active");
}

export async function removeRoutine(context: Context, id: string): Promise<{ id: string }> {
  const existing = await foundRoutine(context, id);
  refuseMoreThanAlerts(context, existing);
  await endAccess(context, existing);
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

/** The caller's own routine whose permissions they change, which only one that asks in a chat has. */
async function permittedRoutine(context: Context, id: string, doing: string): Promise<Routine> {
  const routine = await ownedRoutine(context, id, doing);
  if (!usesAi(routine)) {
    throw new CommandError(
      "invalid_input",
      "This routine does only what it was set up to do. Pause or remove it to stop that.",
    );
  }
  return routine;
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
  const existing = await permittedRoutine(context, id, "add permissions to it");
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
  const existing = await permittedRoutine(context, id, "revoke its permissions");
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
