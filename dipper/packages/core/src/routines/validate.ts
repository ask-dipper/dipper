// Shared validation, view formatting, and run-outcome transitions for routines.
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { needsWebServer } from "../kept.ts";
import { isIntraday, nextRun, parseCron, parseInstant, readableCron } from "../schedule/cron.ts";
import { runAtInWords, scheduleInWords } from "../schedule/words.ts";
import { savedRoutineSkill, skillsFor } from "../skills/repo.ts";
import { personKey } from "../usage/ledger.ts";
import { decideRoutinePause, skipMessage } from "./decide.ts";
import { isGrantable } from "./grants.ts";
import type { PreviousRoutineRun, RoutineRunner, RoutineRunResult } from "./runner.ts";
import {
  MAX_ACTIVE_ROUTINES,
  type Routine,
  type RoutineCreateInput,
  type RoutineDelivery,
  type RoutineKind,
  type RoutineRun,
  type RoutineView,
} from "./schema.ts";
import type { RoutineStore } from "./store.ts";
import { nextRevision } from "../schedule/store.ts";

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

/** A cron schedule makes a recurring routine. A future instant makes a one-off. */
export function validateTiming(
  {
    schedule,
    runAt,
    delivery = "always",
  }: Pick<RoutineCreateInput, "schedule" | "runAt" | "delivery">,
  now: Date,
): ScheduleChoice {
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

/** A prompt can stand alone. Only a named skill can have answers or run without a prompt. */
type ValidatedContent =
  | { readonly prompt: string; readonly skill: null; readonly skillInputs: Record<string, never> }
  | {
      readonly prompt: string | null;
      readonly skill: string;
      readonly skillInputs: Record<string, string>;
    };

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
  raw: {
    readonly prompt?: string | null | undefined;
    readonly skill?: string | null | undefined;
    readonly skillInputs?: Readonly<Record<string, string>> | undefined;
  },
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

/** Ensures the owner has fewer than MAX_ACTIVE_ROUTINES active routines. */
export async function checkActiveLimit(store: RoutineStore, owner: string): Promise<void> {
  const mine = await store.list({ owner });
  if (mine.filter(({ state }) => state === "active").length >= MAX_ACTIVE_ROUTINES) {
    throw new CommandError(
      "invalid_input",
      `You have ${String(MAX_ACTIVE_ROUTINES)} active routines, the most a person can have. Pause or remove one first.`,
    );
  }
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

/** Formats a routine for the caller, omitting owner-only fields for non-owner admins. */
export function viewOfRoutine(context: Context, routine: Routine): RoutineView {
  const isOwner = routine.owner === personKey(context.person.email);
  const scheduleInWordsText =
    routine.kind === "recurring"
      ? scheduleInWords(routine.schedule ?? "")
      : runAtInWords(routine.runAt ?? "", context.timezone);
  const ownerFields = isOwner
    ? {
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

const RECENT_SUMMARIES = 20;
const PAUSE_HISTORY_LIMIT = 250;

/** Returns the newest non-empty summary from this recurring routine's earlier runs. */
export async function lastSummaryOf(
  store: RoutineStore,
  routine: Routine,
): Promise<PreviousRoutineRun | undefined> {
  if (routine.kind !== "recurring") {
    return undefined;
  }
  const runs = await store.runs(routine.id, { limit: RECENT_SUMMARIES });
  for (const run of runs) {
    if ((run.outcome === "ran" || run.outcome === "quiet") && run.summary !== null) {
      const summary = run.summary.trim();
      if (summary !== "") {
        return { at: run.at, outcome: run.outcome, summary };
      }
    }
  }
  return undefined;
}

function isRoutineIntraday(schedule: string | null): boolean {
  const cron = readableCron(schedule ?? "");
  return cron !== undefined && isIntraday(cron);
}

/** Finished run payload for recording outcomes and evaluating pause guardrails. */
interface FinishedRoutineRun {
  readonly at: Date;
  readonly requestId: string;
  readonly result: RoutineRunResult;
  readonly runner?: RoutineRunner | undefined;
}

/** Whether a one-off's time had come when a run began, so that run was the one it is for. */
export function ranOnTime({ runAt }: Routine, ranAt: string): boolean {
  return runAt !== null && Date.parse(ranAt) >= Date.parse(runAt);
}

/** How many times finishing a one-off tries again after an edit. The next pass finishes the rest. */
const FINISH_TRIES = 3;

/**
 * Completes a one-off that ran, or pauses one that couldn't. The owner may have edited it since the
 * run began: it still finishes, unless they gave it a later time to run at or paused it.
 */
async function finishOneOff(store: RoutineStore, routine: Routine, run: RoutineRun): Promise<void> {
  const change =
    run.outcome === "ran"
      ? { state: "completed" as const, pausedReason: null }
      : { state: "paused" as const, pausedReason: run.error ?? "The routine couldn't run." };
  let latest: Routine | undefined = routine;
  for (let attempt = 0; attempt < FINISH_TRIES && latest !== undefined; attempt += 1) {
    const updatedAt = nextRevision(latest.updatedAt, new Date(run.at));
    if (await store.setState(routine.id, { ...change, updatedAt }, latest.updatedAt)) {
      return;
    }
    const edited = await store.get(routine.id);
    latest = edited?.state === "active" && ranOnTime(edited, run.at) ? edited : undefined;
  }
}

/** Finishes a one-off whose run was recorded, where a crash or an edit left it active. */
export async function finishRecordedOneOff(store: RoutineStore, routine: Routine): Promise<void> {
  const [run] = await store.runs(routine.id, { limit: 1 });
  if (run !== undefined) {
    await finishOneOff(store, routine, run);
  }
}

async function finishRecurring(
  store: RoutineStore,
  routine: Routine,
  finished: FinishedRoutineRun,
  run: RoutineRun,
  history: readonly RoutineRun[],
): Promise<void> {
  const { at, requestId, result, runner } = finished;
  const pause = decideRoutinePause({
    routine,
    history,
    run,
    at,
    intraday: isRoutineIntraday(routine.schedule),
    fatal: "fatal" in result && result.fatal,
  });
  if (pause === undefined) {
    return;
  }
  const paused = await store.setState(
    routine.id,
    { state: "paused", pausedReason: pause.reason, updatedAt: run.at },
    routine.updatedAt,
  );
  if (!paused || !pause.postNote || runner?.postNote === undefined) {
    return;
  }
  const target =
    routine.conversation === null && result.conversation !== null
      ? { ...routine, conversation: result.conversation }
      : routine;
  await runner.postNote(target, { at, requestId: `${requestId}:paused`, reason: pause.reason });
}

/** Records a finished run and applies one-off completion or recurring pause guardrails. */
export async function recordRoutineOutcome(
  store: RoutineStore,
  routine: Routine,
  finished: FinishedRoutineRun,
): Promise<void> {
  const { result } = finished;
  const run: RoutineRun = {
    at: finished.at.toISOString(),
    outcome: result.outcome,
    summary: "summary" in result ? result.summary : null,
    error:
      result.outcome === "skipped" ? (result.error ?? skipMessage(result.reason)) : result.error,
    conversation: result.conversation,
    costUsd: "costUsd" in result ? result.costUsd : null,
  };
  const history =
    routine.kind === "recurring"
      ? await store.runs(routine.id, { limit: PAUSE_HISTORY_LIMIT })
      : [];
  const continuation = result.outcome === "waiting" ? result.continuation : undefined;
  const recorded = await store.addRun(routine.id, run, finished.requestId, continuation);
  if (!recorded || result.outcome === "waiting") {
    return;
  }
  if (routine.kind === "one_off") {
    await finishOneOff(store, routine, run);
    return;
  }
  await finishRecurring(store, routine, finished, run, history);
}
