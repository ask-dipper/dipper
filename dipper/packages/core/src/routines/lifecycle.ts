// Reads and changes routine records with the caller's ownership, timing, and delivery rules.
import { randomUUID } from "node:crypto";
import type { Commands, Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { kept } from "../kept.ts";
import { parseCron, parseInstant } from "../schedule/cron.ts";
import { isRoutineKey, personKey } from "../access/person.ts";
import { callerOf, openWork } from "../tasks/open.ts";
import { forgetFrom } from "../kernel/runs.ts";
import { refuseOutside } from "./calls.ts";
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

type Timing = Pick<RoutineSettings, "schedule" | "runAt" | "delivery" | "alert">;

/** An alert and a schedule each take the place of what started it before. */
function recurringTiming(existing: Routine, changes: Omit<RoutineUpdateInput, "id">): Timing {
  const { schedule, alert, runAt, delivery = existing.delivery } = changes;
  if (runAt !== undefined) {
    throw new CommandError("invalid_input", "A recurring routine uses schedule, not runAt.");
  }
  if (schedule !== undefined && alert !== undefined) {
    throw new CommandError("invalid_input", "Give either schedule or alert, not both.");
  }
  if (schedule !== undefined) {
    return { schedule: parseCron(schedule).source, runAt: null, delivery, alert: null };
  }
  return alert === undefined
    ? { schedule: existing.schedule, runAt: null, delivery, alert: existing.alert ?? null }
    : { schedule: null, runAt: null, delivery, alert };
}

function updatedTiming(
  existing: Routine,
  changes: Omit<RoutineUpdateInput, "id">,
  now: Date,
): Timing {
  if (existing.kind === "recurring") {
    return recurringTiming(existing, changes);
  }
  if (changes.alert !== undefined) {
    throw new CommandError("invalid_input", "Only a recurring routine can start from an alert.");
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
  const found = await ownedRoutine(context, id, "change it");
  if (found.state === "completed") {
    throw new CommandError("invalid_input", "A completed one-off routine cannot be changed.");
  }
  if (found.workspace && changes.alert !== undefined) {
    throw new CommandError("invalid_input", "A routine the workspace owns runs on a schedule.");
  }
  const now = context.now();
  const timing = updatedTiming(found, changes, now);
  const as = await asRoutine(context, found);
  const content = await updatedContent(as, commands, found, changes);
  await renameEntry(context, found, (changes.name ?? found.name).trim());
  const existing = doesOther(changes) ? await onlyOwnSignIns(context, found) : found;
  const settings: RoutineSettings = {
    name: (changes.name ?? existing.name).trim(),
    ...timing,
    ...(await startingAlert(context, changes.alert)),
    ...content,
    updatedAt: nextRoutineRevision(existing.updatedAt, now),
  };
  const store = routinesOf(context);
  const written = await store.setSettings(id, settings, existing.updatedAt);
  return reread(store, written, { ...existing, ...settings });
}

/** Whether the edit changes what the routine does, and not only when or how it reports. */
const doesOther = ({ prompt, skill, skillInputs, task }: Omit<RoutineUpdateInput, "id">): boolean =>
  [prompt, skill, skillInputs, task].some((each) => each !== undefined);

/** What it runs after the edit. One that runs a task never becomes one with a chat, or the reverse. */
async function updatedContent(
  context: Context,
  commands: Commands,
  existing: Routine,
  changes: Pick<RoutineUpdateInput, "prompt" | "skill" | "skillInputs" | "task">,
): Promise<ValidatedContent> {
  const { prompt, skill, task = existing.task } = changes;
  if (existing.task || changes.task) {
    if (!existing.task || asksInChat(changes)) {
      throw new CommandError(
        "invalid_input",
        "A routine runs either a task or a prompt or skill in a chat. Make a new one to change which.",
      );
    }
    return validateTask(context, commands, { task });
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
  const alert = await startingAlert(context, input.alert);
  const content = await (input.task === undefined
    ? validateContent(context, input)
    : validateTask(context, commands, input));
  const conversation = await createdIn(context, input, timing.kind);
  const at = now.toISOString();
  const routine: StoredRoutine = {
    id: randomUUID(),
    owner,
    name: input.name.trim(),
    ...timing,
    ...alert,
    ...content,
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
  if (existing.state === "completed") {
    throw new CommandError("invalid_input", "A completed one-off routine cannot be paused.");
  }
  return setRoutineState(context, existing, "paused");
}

/** Refuses a routine that nothing would start again. */
function checkCanResume({ now }: Pick<Context, "now">, existing: Routine): void {
  if (
    existing.kind === "recurring" &&
    existing.schedule === null &&
    typeof existing.alert !== "string"
  ) {
    throw new CommandError("invalid_input", "Choose a schedule before resuming this routine.");
  }
  if (existing.state === "completed") {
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
  await endAccess(context, await foundRoutine(context, id));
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
  if (routine.task) {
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
