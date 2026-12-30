// Shared validation and view formatting for routines.
import { chatOffNow } from "../ai-calls/chat-off.ts";
import { CHAT_OFF } from "../ai/settings-file.ts";
import type { Commands, Context } from "../command.ts";
import { CommandError, ifMissing } from "../errors.ts";
import { needsWebServer } from "../kept.ts";
import { dueSince, nextRun, parseCron, parseInstant, readableCron } from "../schedule/cron.ts";
import { cronLine } from "../schedule/plain.ts";
import { runAtInWords, scheduleInWords } from "../schedule/words.ts";
import { savedRoutineSkill, skillsFor } from "../skills/repo.ts";
import { personKey } from "../access/person.ts";
import { checkTask } from "./calls.ts";
import { isGrantable } from "./grants.ts";
import {
  MAX_ACTIVE_PLAIN,
  MAX_ACTIVE_ROUTINES,
  usesAi,
  type Routine,
  type RoutineCreateInput,
  type RoutineDelivery,
  type RoutineKind,
  type RoutineView,
  type StoredRoutine,
  type TaskCall,
  type WorkspaceView,
} from "./schema.ts";

/** A new one-off always reports. Only a recurring routine can go quiet. */
type ScheduleChoice =
  | {
      readonly kind: "recurring";
      readonly schedule: string;
      readonly runAt: null;
      readonly delivery: RoutineDelivery;
    }
  | {
      readonly kind: "one_off";
      readonly schedule: null;
      readonly runAt: string;
      readonly delivery: "always";
    };

/** How often a check on new data looks when nobody says: as often as a schedule may. */
const HOURLY = cronLine({ every: "hour" });

const whenUnsaid = (
  check: RoutineCreateInput["check"] | undefined,
  runAt: string | undefined,
): string | undefined => (check?.newData === true && runAt === undefined ? HOURLY : undefined);

/** A cron schedule makes a recurring routine. A future instant makes a one-off. */
export function validateTiming(
  {
    runAt,
    check,
    schedule: asked,
    delivery = "always",
  }: Pick<RoutineCreateInput, "schedule" | "runAt" | "check" | "delivery">,
  now: Date,
): ScheduleChoice {
  const schedule = asked ?? whenUnsaid(check, runAt);
  if (schedule !== undefined && runAt === undefined) {
    const { source } = parseCron(cronLine(schedule));
    return { kind: "recurring", schedule: source, runAt: null, delivery };
  }
  if (check !== undefined) {
    throw new CommandError("invalid_input", "A check needs a schedule that says when to look.");
  }
  if (runAt !== undefined && schedule === undefined) {
    return {
      kind: "one_off",
      schedule: null,
      runAt: validateFutureInstant(runAt, now),
      delivery: oneOffDelivery(delivery),
    };
  }
  throw new CommandError(
    "invalid_input",
    "Give either schedule (a five-field cron expression) or runAt (an ISO 8601 timestamp), not both.",
  );
}

/** Parses a one-off timestamp and ensures it is strictly in the future. */
export function validateFutureInstant(runAt: string, now: Date): string {
  const at = parseInstant(runAt);
  if (at.getTime() <= now.getTime()) {
    throw new CommandError("invalid_input", "The scheduled time runAt must be in the future.");
  }
  return at.toISOString();
}

export function oneOffDelivery(delivery: RoutineDelivery): "always" {
  if (delivery === "quiet_when_unchanged") {
    throw new CommandError(
      "invalid_input",
      "One-off routines always report and cannot use quiet_when_unchanged delivery.",
    );
  }
  return delivery;
}

/** What a routine with only a check runs, which is to send a message. */
export const NO_WORK = { prompt: null, skill: null, skillInputs: {}, task: null } as const;

/** A task, a prompt, a skill, or a task chained into a prompt or skill. */
export type ValidatedContent =
  | typeof NO_WORK
  | {
      readonly prompt: null;
      readonly skill: null;
      readonly skillInputs: Record<string, never>;
      readonly task: TaskCall;
    }
  | {
      readonly prompt: string;
      readonly skill: null;
      readonly skillInputs: Record<string, never>;
      readonly task: TaskCall | null;
    }
  | {
      readonly prompt: string | null;
      readonly skill: string;
      readonly skillInputs: Record<string, string>;
      readonly task: TaskCall | null;
    };

/** What a person asked a routine to run, and when. */
interface Asked extends AskedInChat {
  readonly task?: TaskCall | null | undefined;
}

/** What only a routine with a chat takes. */
interface AskedInChat {
  readonly prompt?: string | null | undefined;
  readonly skill?: string | null | undefined;
  readonly skillInputs?: Readonly<Record<string, string>> | undefined;
}

export const asksInChat = ({ prompt, skill, skillInputs = {} }: AskedInChat): boolean =>
  (prompt ?? skill ?? null) !== null || Object.keys(skillInputs).length > 0;

function normalizePrompt(prompt: string | null | undefined): string | null {
  if (prompt === undefined || prompt === null) {
    return null;
  }
  const trimmed = prompt.trim();
  return trimmed === "" ? null : trimmed;
}

function normalizeSkillInputs(raw: Readonly<Record<string, string>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    const trimmed = value.trim();
    if (trimmed !== "") {
      out[key] = trimmed;
    }
  }
  return out;
}

/** Validates prompt, bound skill availability, and declared skill input answers. */
export async function validateContent(
  context: Context,
  raw: AskedInChat,
  previousSkill?: string | null,
): Promise<ValidatedContent> {
  const prompt = normalizePrompt(raw.prompt);
  const skill = raw.skill ?? null;
  const inputs = normalizeSkillInputs(raw.skillInputs ?? {});
  if (skill !== null) {
    await checkSkillInputs(context, skill, inputs, skill === previousSkill);
    return { prompt, skill, skillInputs: inputs, task: null };
  }
  if (prompt === null) {
    throw new CommandError(
      "invalid_input",
      "Give a prompt, a skill, a task, or a check to be told about.",
    );
  }
  if (Object.keys(inputs).length > 0) {
    throw new CommandError("invalid_input", "skillInputs can only be set when a skill is named.");
  }
  return { prompt, skill: null, skillInputs: {}, task: null };
}

async function checkSkillInputs(
  context: Context,
  skillName: string,
  inputs: Readonly<Record<string, string>>,
  existing: boolean,
): Promise<void> {
  const found = existing
    ? await savedRoutineSkill(context, skillName)
    : (await skillsFor(context)).find(({ name }) => name === skillName);
  if (found === undefined) {
    throw new CommandError("not_found", `There is no skill named ${skillName}.`);
  }
  const declared = found.inputs ?? [];
  const allowed = new Set(declared.map(({ name }) => name));
  const unknown = Object.keys(inputs).filter((key) => !allowed.has(key));
  if (unknown.length > 0) {
    throw new CommandError(
      "invalid_input",
      `The skill ${skillName} has no input named ${unknown.join(", ")}.`,
    );
  }
  const missing = declared
    .filter(({ name, required }) => required && (inputs[name] ?? "") === "")
    .map(({ name }) => name);
  if (missing.length > 0) {
    throw new CommandError(
      "invalid_input",
      `The skill ${skillName} requires answers for: ${missing.join(", ")}.`,
    );
  }
}

async function resolveOneOffConversation(
  context: Context,
  owner: string,
  conversation: string | undefined,
): Promise<string | null> {
  if (conversation === undefined) {
    return null;
  }
  if (conversation === "current") {
    const origin = context.origin?.conversation;
    if (origin === undefined) {
      throw new CommandError(
        "invalid_input",
        "conversation: 'current' can only be used inside a chat conversation.",
      );
    }
    return origin;
  }
  if (context.routineRunner === undefined) {
    // Saved unchecked, a wrong ID would only show when the routine fires.
    throw needsWebServer(
      context,
      `Checking conversation ${conversation}`,
      "Chat isn't set up, so there is no such conversation. Leave conversation out for a new one.",
    );
  }
  if (!(await context.routineRunner.hasConversation(owner, conversation))) {
    throw new CommandError("not_found", `There is no conversation ${conversation}.`);
  }
  return conversation;
}

/** Resolves or creates the conversation ID for a newly created routine. */
export async function resolveCreateConversation(
  context: Context,
  target: {
    readonly kind: RoutineKind;
    readonly name: string;
    readonly conversation?: string | undefined;
  },
): Promise<string | null> {
  const owner = personKey(context.person.email);
  if (target.kind === "one_off") {
    return resolveOneOffConversation(context, owner, target.conversation);
  }
  if (target.conversation !== undefined) {
    throw new CommandError(
      "invalid_input",
      "Recurring routines own their own conversation and cannot target an existing conversation.",
    );
  }
  return context.routineRunner === undefined
    ? null
    : context.routineRunner.createConversation(owner, target.name);
}

/** Refuses one more active routine than its owner may have, of those with AI or of those without. */
export async function checkActiveLimit(
  context: Context,
  owner: string,
  routine: Partial<Pick<StoredRoutine, "prompt" | "skill">>,
): Promise<void> {
  const ai = usesAi(routine);
  const mine = ((await context.routines?.list({ owner })) ?? []).filter(
    (each) => each.state === "active" && usesAi(each) === ai,
  );
  const [most, what] = ai
    ? [MAX_ACTIVE_ROUTINES, "routines that use AI"]
    : [MAX_ACTIVE_PLAIN, "alerts and routines without AI"];
  if (mine.length >= most) {
    throw new CommandError(
      "invalid_input",
      `You have ${String(most)} active ${what}, the most a person can have. Pause or remove one first.`,
    );
  }
}

/** Checks a routine's task, and any prompt or skill chained after it. */
export async function validateTask(
  context: Context,
  commands: Commands,
  { task, ...others }: Asked,
  previousSkill?: string | null,
): Promise<ValidatedContent> {
  if (!task) {
    throw new CommandError(
      "invalid_input",
      "Give a prompt, a skill, a task, or a check to be told about.",
    );
  }
  await checkTask(context, commands, task);
  if (!asksInChat(others)) {
    return { prompt: null, skill: null, skillInputs: {}, task };
  }
  const chat = await validateContent(context, others, previousSkill);
  return { ...chat, task };
}

function nextRunFor(routine: Routine, context: Context): string | null {
  if (routine.state !== "active") {
    return null;
  }
  if (routine.kind === "one_off") {
    return routine.runAt;
  }
  // One kept with a schedule Dipper can't read has no next run, and the scheduler pauses it.
  const cron = readableCron(routine.schedule ?? "");
  const { timezone, alertSettings } = context;
  // Only a check waits for the quiet period to end.
  const held = routine.check ? { quiet: alertSettings?.quiet, since: dueSince(routine) } : {};
  const next = cron && nextRun(cron, { timezone, ...held }, context.now());
  return next?.toISOString() ?? null;
}

const recurringSchedule = ({ schedule }: Routine): string =>
  schedule === null ? "Schedule required" : scheduleInWords(schedule);

/** What the caller may do with routines that aren't their own, from one read of access.yaml. */
export interface Keeper {
  /** Whether the routine is the caller's, or the workspace's and theirs to look after. */
  readonly has: (routine: Pick<StoredRoutine, "owner">) => boolean;
  /** Who and what the workspace's routine is, and undefined for a person's. */
  readonly workspace: (routine: StoredRoutine) => WorkspaceView | undefined;
}

/** Whether the routine has work due that only an AI model can do. */
const needsChat = (routine: Routine): boolean => routine.state === "active" && usesAi(routine);

/**
 * Why the AI work of these routines waits, or undefined when none has any or chat is on. They are
 * kept, and run once it is back (concept/models-and-usage.md#turning-chat-off).
 */
export async function chatWait(
  context: Context,
  routines: readonly Routine[],
): Promise<string | undefined> {
  if (!routines.some(needsChat)) {
    return undefined;
  }
  const off =
    context.routineRunner === undefined
      ? await chatOffNow(context).catch(ifMissing(undefined))
      : await context.routineRunner.off();
  const why = off === "off" || off === "not_set_up" ? CHAT_OFF[off] : off;
  return why === undefined ? undefined : `Its AI work waits until chat is on. ${why}`;
}

/** What a routine's view says that takes more than the routine to know. */
interface Known {
  /** chatWait's answer. */
  readonly waiting?: string | undefined;
  readonly checkInWords?: string | undefined;
  /** emailOff's answer. */
  readonly emailOff?: string | undefined;
}

/** What only its owner, or who looks after it, reads. */
const ownerFieldsOf = (routine: Routine): Partial<RoutineView> => ({
  ...(routine.task ? { task: routine.task } : {}),
  prompt: routine.prompt,
  skill: routine.skill,
  skillInputs: routine.skillInputs,
  conversation: routine.conversation,
  grants: routine.grants.filter(isGrantable),
});

const knownOf = (
  routine: Routine,
  { waiting, checkInWords, emailOff }: Known,
): Partial<RoutineView> => ({
  ...(checkInWords === undefined ? {} : { checkInWords }),
  ...(waiting !== undefined && needsChat(routine) ? { waiting } : {}),
  ...(emailOff === undefined ? {} : { emailOff }),
});

/** Formats a routine for the caller, omitting what only its owner or keepers read for other admins. */
export function viewOfRoutine(
  context: Context,
  { has, workspace }: Pick<Keeper, "has" | "workspace">,
  routine: Routine,
  known: Known = {},
): RoutineView {
  const held = workspace(routine);
  const scheduleInWordsText =
    routine.kind === "recurring"
      ? recurringSchedule(routine)
      : runAtInWords(routine.runAt ?? "", context.timezone);
  return {
    id: routine.id,
    owner: routine.owner,
    name: routine.name,
    kind: routine.kind,
    schedule: routine.schedule,
    runAt: routine.runAt,
    delivery: routine.delivery,
    ...(routine.channel ? { channel: routine.channel } : {}),
    state: routine.state,
    pausedReason: routine.pausedReason,
    createdAt: routine.createdAt,
    updatedAt: routine.updatedAt,
    lastRun: routine.lastRun,
    spendUsd: routine.spendUsd,
    scheduleInWords: scheduleInWordsText,
    nextRunAt: nextRunFor(routine, context),
    ...(held === undefined ? {} : { workspace: held }),
    ...(routine.check ? { check: routine.check } : {}),
    ...knownOf(routine, known),
    ...(has(routine) ? ownerFieldsOf(routine) : {}),
  };
}
