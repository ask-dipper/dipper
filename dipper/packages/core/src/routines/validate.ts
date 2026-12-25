// Shared validation and view formatting for routines.
import { MAX_ACTIVE } from "../alerts/schema.ts";
import type { Commands, Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { needsWebServer } from "../kept.ts";
import { nextRun, parseCron, parseInstant, readableCron } from "../schedule/cron.ts";
import { runAtInWords, scheduleInWords } from "../schedule/words.ts";
import { savedRoutineSkill, skillsFor } from "../skills/repo.ts";
import { personKey } from "../access/person.ts";
import type { TaskCall } from "../tasks/call.ts";
import { checkTask, needsOf } from "./calls.ts";
import { isGrantable } from "./grants.ts";
import {
  MAX_ACTIVE_ROUTINES,
  type Routine,
  type RoutineCreateInput,
  type RoutineDelivery,
  type RoutineKind,
  type RoutineView,
  type StoredRoutine,
} from "./schema.ts";

/** A new one-off always reports. Only a recurring routine can go quiet. */
type ScheduleChoice =
  | {
      readonly kind: "recurring";
      readonly schedule: string | null;
      readonly runAt: null;
      readonly delivery: RoutineDelivery;
    }
  | {
      readonly kind: "one_off";
      readonly schedule: null;
      readonly runAt: string;
      readonly delivery: "always";
    };

/** A cron schedule makes a recurring routine. A future instant makes a one-off. */
export function validateTiming(
  {
    schedule,
    runAt,
    senders,
    alert,
    delivery = "always",
  }: Pick<RoutineCreateInput, "schedule" | "runAt" | "senders" | "alert" | "delivery">,
  now: Date,
): ScheduleChoice {
  if (senders !== undefined || alert !== undefined) {
    if ([senders, alert, schedule, runAt].filter((each) => each !== undefined).length > 1) {
      throw new CommandError(
        "invalid_input",
        "Give only one of senders, alert, schedule or runAt.",
      );
    }
    return { kind: "recurring", schedule: null, runAt: null, delivery };
  }
  if (schedule !== undefined && runAt === undefined) {
    return { kind: "recurring", schedule: parseCron(schedule).source, runAt: null, delivery };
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

/** A task or a prompt can stand alone. Only a named skill can have answers or run without a prompt. */
export type ValidatedContent =
  | {
      readonly prompt: null;
      readonly skill: null;
      readonly skillInputs: Record<string, never>;
      readonly task: TaskCall;
    }
  | { readonly prompt: string; readonly skill: null; readonly skillInputs: Record<string, never> }
  | {
      readonly prompt: string | null;
      readonly skill: string;
      readonly skillInputs: Record<string, string>;
    };

/** What a person asked a routine to run, and when. */
interface Asked extends AskedInChat, Pick<StoredRoutine, "kind"> {
  readonly task?: TaskCall | null | undefined;
  readonly senders?: readonly string[] | null | undefined;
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
    return { prompt, skill, skillInputs: inputs };
  }
  if (prompt === null) {
    throw new CommandError("invalid_input", "Give a prompt, a skill, or both.");
  }
  if (Object.keys(inputs).length > 0) {
    throw new CommandError("invalid_input", "skillInputs can only be set when a skill is named.");
  }
  return { prompt, skill: null, skillInputs: {} };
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

const activeOf = (items: readonly { readonly state: string }[]): number =>
  items.filter(({ state }) => state === "active").length;

/** How many of the owner's alerts and routines that run without AI are active. One limit holds them. */
export async function plainActive(context: Context, owner: string): Promise<number> {
  const [alerts = [], routines = []] = await Promise.all([
    context.alerts?.list(owner),
    context.routines?.list({ owner }),
  ]);
  return activeOf(alerts) + activeOf(routines.filter(({ task }) => task));
}

/** Refuses one more active routine than its owner may have, of those with AI or of those without. */
export async function checkActiveLimit(
  context: Context,
  owner: string,
  { task }: Pick<StoredRoutine, "task">,
): Promise<void> {
  if (task) {
    if ((await plainActive(context, owner)) >= MAX_ACTIVE) {
      throw new CommandError(
        "invalid_input",
        `You have ${String(MAX_ACTIVE)} active alerts and routines without AI, the most a person can have. Pause or remove one first.`,
      );
    }
    return;
  }
  const mine = (await context.routines?.list({ owner })) ?? [];
  if (activeOf(mine.filter((each) => !each.task)) >= MAX_ACTIVE_ROUTINES) {
    throw new CommandError(
      "invalid_input",
      `You have ${String(MAX_ACTIVE_ROUTINES)} active routines, the most a person can have. Pause or remove one first.`,
    );
  }
}

/** Checks what a routine without a chat is to run, and that nothing else is asked of it. */
export async function validateTask(
  context: Context,
  commands: Commands,
  { task, kind, senders, ...others }: Asked,
): Promise<ValidatedContent> {
  if (!task || asksInChat(others)) {
    throw new CommandError("invalid_input", "Give a task, or a prompt or skill, not both.");
  }
  await checkTask(context, commands, task, { keepsGrants: kind === "recurring" && !senders });
  return { prompt: null, skill: null, skillInputs: {}, task };
}

function nextRunFor(routine: Routine, context: Context): string | null {
  if (routine.state !== "active") {
    return null;
  }
  if (routine.kind === "one_off") {
    return routine.runAt;
  }
  const cron = readableCron(routine.schedule ?? "");
  const next = cron && nextRun(cron, { timezone: context.timezone }, context.now());
  return next?.toISOString() ?? null;
}

function recurringSchedule(routine: Routine, isOwner: boolean): string {
  if (typeof routine.alert === "string") {
    return "When an alert turns true";
  }
  if (!routine.senders) {
    return scheduleInWords(routine.schedule ?? "");
  }
  return isOwner
    ? `On messages from ${routine.senders.join(", ")}`
    : "On messages from selected senders";
}

/** Formats a routine for the caller, omitting owner-only fields for non-owner admins. */
export function viewOfRoutine(context: Context, routine: Routine): RoutineView {
  const isOwner = routine.owner === personKey(context.person.email);
  const scheduleInWordsText =
    routine.kind === "recurring"
      ? recurringSchedule(routine, isOwner)
      : runAtInWords(routine.runAt ?? "", context.timezone);
  const needs = needsOf(routine);
  const ownerFields = isOwner
    ? {
        ...(routine.senders ? { senders: routine.senders } : {}),
        ...(typeof routine.alert === "string" ? { alert: routine.alert } : {}),
        ...(routine.task ? { task: routine.task } : {}),
        ...(needs === undefined ? {} : { needs }),
        prompt: routine.prompt,
        skill: routine.skill,
        skillInputs: routine.skillInputs,
        conversation: routine.conversation,
        grants: routine.grants.filter(isGrantable),
      }
    : {};
  return {
    id: routine.id,
    owner: routine.owner,
    name: routine.name,
    kind: routine.kind,
    schedule: routine.schedule,
    runAt: routine.runAt,
    delivery: routine.delivery,
    state: routine.state,
    pausedReason: routine.pausedReason,
    createdAt: routine.createdAt,
    updatedAt: routine.updatedAt,
    lastRun: routine.lastRun,
    spendUsd: routine.spendUsd,
    scheduleInWords: scheduleInWordsText,
    nextRunAt: nextRunFor(routine, context),
    ...ownerFields,
  };
}
