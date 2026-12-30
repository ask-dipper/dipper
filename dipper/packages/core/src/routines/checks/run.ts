// One run of a routine's check, as its owner (concept/alerts.md): whether it has anything new to
// check, what it finds, the message it calls for, and the state that leaves the routine in.
import type { Context } from "../../command.ts";
import { coverageOf } from "../../query/coverage.ts";
import { visibleMeta } from "../../cube/request.ts";
import { personalMembers } from "../../cube/personal.ts";
import { CommandError } from "../../errors.ts";
import type { WorkStore } from "../../kernel/store.ts";
import { checkMembers, runCheck, type Covered } from "./check.ts";
import { isIntraday, readableCron, type Quiet } from "../../schedule/cron.ts";
import {
  decide,
  recordedRun,
  type CheckMessageKind,
  type Decision,
  type Outcome,
  type ProblemMessageKind,
  type Told,
} from "./decide.ts";
import type { FailureSettings } from "../../client-config/file.ts";
import { doesWork, type Checking, type StoredRoutine } from "../schema.ts";
import type { RoutineStore } from "../store.ts";
import { isNew } from "./new-data.ts";
import type { CheckResult, CheckStanding, Finding, RoutineCheck } from "./schema.ts";
import { afterRun, standingBefore } from "./standing.ts";

/** A channel gets a reason or the check's shareable result. Personal values stay in run history. */
export type AlertMessage = {
  readonly alert: Pick<StoredRoutine, "id" | "owner" | "name" | "state"> &
    Pick<RoutineCheck, "note" | "channel" | "app">;
} & (
  | { readonly kind: ProblemMessageKind; readonly reason: string }
  | {
      readonly kind: CheckMessageKind;
      readonly check: Finding | "withheld";
      readonly asOf: string | null;
    }
);

export interface CheckParts {
  readonly store: Pick<RoutineStore, "get" | "list" | "setState" | "standing" | "setStanding">;
  readonly work: WorkStore;
  /** The workspace's settings, read on every pass, so a change to them needs no restart. */
  readonly settings: () => Promise<{
    readonly timezone: string;
    readonly quiet: Quiet | undefined;
    readonly failures: FailureSettings;
  }>;
  /** The context a check runs in, as its owner, or undefined when they aren't listed. */
  readonly contextOf: (owner: string) => Promise<Context | undefined>;
  /**
   * Sends a message to the routine's owner, and says which channel it missed when only one of two
   * took it. Unset, a message that is due isn't sent.
   */
  readonly deliver?: (message: AlertMessage, by: SentBy) => Promise<string | undefined>;
  /** Told of a failure that isn't a check's own, such as a message that couldn't be sent. */
  readonly report: (error: unknown) => void;
}

/** The run a message comes from. It sends one at most. */
export interface SentBy {
  /** When the run started. */
  readonly at: Date;
  /** The kernel's ID of the run, which it keeps when it is done again after a failed save. */
  readonly run: string;
}

export type RunParts = CheckParts &
  SentBy & {
    /**
     * True when a person asked for this run (routine.run). It then checks data that hasn't changed,
     * and sends whenever the check is true, even if the owner was already told.
     */
    readonly asked?: boolean;
  };

/** Leave the query, its filters, and the check SQL out of every channel. */
function messageAlert(
  { id, owner, name, check: { note, channel, app } }: Checking,
  state: StoredRoutine["state"],
): AlertMessage["alert"] {
  return { id, owner, name, note, channel, app, state };
}

/** Why the message didn't go out, for its owner. Only a true check is told again. */
function whyUnsent({ alert, kind }: AlertMessage, error: unknown): string {
  if (error instanceof CommandError) {
    return error.message;
  }
  const what =
    alert.channel === "email"
      ? "The email couldn't be sent."
      : "The message couldn't be delivered.";
  return kind === "triggered" || kind === "still_true" || kind === "new_data"
    ? `${what} It tries again the next time the check is true.`
    : what;
}

/** Sends the message, and says whether it went out. A message that can't be sent is reported. */
async function send(parts: RunParts, message: AlertMessage): Promise<Told> {
  if (parts.deliver === undefined) {
    return { sent: false, unsent: whyUnsent(message, undefined) };
  }
  try {
    const missed = await parts.deliver(message, { at: parts.at, run: parts.run });
    return missed === undefined ? { sent: true } : { sent: true, unsent: missed };
  } catch (error) {
    parts.report(error);
    return { sent: false, unsent: whyUnsent(message, error) };
  }
}

/** Whether anything the check reads is flagged as personal data. True when Cube can't say. */
async function readsPersonal(check: RoutineCheck, context: Context): Promise<boolean> {
  try {
    const meta = await visibleMeta(context);
    const flagged = personalMembers(meta);
    return checkMembers(check).some((member) => flagged.has(member));
  } catch (error) {
    if (error instanceof CommandError) {
      return true;
    }
    throw error;
  }
}

/**
 * Sets the state of the routine the pass read, and says whether it did. One its owner changed
 * since then keeps their change, and one that is off stays as it is.
 */
async function setState(
  parts: Pick<RunParts, "store" | "at">,
  routine: Checking,
  state: NewState,
): Promise<boolean> {
  if (routine.state !== "active") {
    return false;
  }
  const change = { ...state, updatedAt: parts.at.toISOString() };
  return parts.store.setState(routine.id, change, routine.updatedAt);
}

type NewState = Pick<StoredRoutine, "state" | "pausedReason">;

/** Pauses the routine for a reason Dipper gives, and tells its owner when there is one to tell. */
export async function pause(
  parts: RunParts,
  routine: Checking,
  reason: string,
): Promise<CheckResult> {
  const state = { state: "paused", pausedReason: reason } as const;
  if (await setState(parts, routine, state)) {
    await send(parts, { kind: "paused", alert: messageAlert(routine, state.state), reason });
  }
  return { run: null, stopped: reason, message: false };
}

/** The coverage of what the check reads, or why it couldn't be read. */
type Coverage = Covered | { readonly error: unknown };

/** Reads the coverage once for the run: it decides whether the check runs, and dates its result. */
async function coverageFor(check: RoutineCheck, context: Context): Promise<Coverage> {
  try {
    return { asOf: await coverageOf(context, checkMembers(check)) };
  } catch (error) {
    // Not handled here: the check's run fails with it (outcomeOf).
    return { error };
  }
}

/** What the check finds, as its owner. A failure is the run's outcome, not the pass's. */
async function outcomeOf(parts: RunParts, checked: Checked): Promise<Outcome> {
  const { check, context, coverage } = checked;
  try {
    if ("error" in coverage) {
      // The check can't say how complete its data is, so the run fails as the read did.
      throw coverage.error;
    }
    const { result, asOf } = await runCheck(context, check, coverage);
    return { kind: "checked", check: result, asOf };
  } catch (error) {
    if (error instanceof CommandError) {
      if (error.code === "restricted") {
        throw error;
      }
      return { kind: "failed", error: error.message };
    }
    parts.report(error);
    return { kind: "failed", error: "The check couldn't run." };
  }
}

/** Says of a check on new data whether there is any, which its query can't. */
function onNewData(outcome: Outcome, check: RoutineCheck, before: CheckStanding): Outcome {
  if (outcome.kind === "failed" || check.newData === undefined) {
    return outcome;
  }
  const triggered = isNew(check.newData, outcome.asOf, before);
  const row = { ...outcome.check.row, triggered };
  return { ...outcome, check: { ...outcome.check, triggered, row } };
}

/** A check that is about to run, with the coverage read for it. */
interface Checked {
  readonly check: RoutineCheck;
  readonly context: Context;
  readonly coverage: Coverage;
}

/** Whether the data the check reads is known to be no newer than at its last run. */
function noNewData(coverage: Coverage, { asOf }: CheckStanding): boolean {
  // A coverage that couldn't be read skips nothing: the check's run says why.
  return asOf !== null && "asOf" in coverage && coverage.asOf === asOf;
}

/** Pauses one whose owner has left. Nobody is told. */
export async function pauseLeft(
  parts: Pick<RunParts, "store" | "at">,
  routine: Checking,
): Promise<CheckResult> {
  const stopped = "Its owner is no longer listed in access.yaml.";
  await setState(parts, routine, { state: "paused", pausedReason: stopped });
  return { run: null, stopped, message: false };
}

/** Runs a routine's check, and does what follows from it. The kernel keeps what it gives. */
export async function runRoutineCheck(parts: RunParts, routine: Checking): Promise<CheckResult> {
  const { at } = parts;
  const { check } = routine;
  const context = await parts.contextOf(routine.owner);
  if (context === undefined) {
    return pauseLeft(parts, routine);
  }
  const standing = await standingBefore(parts, routine);
  const coverage = await coverageFor(check, context);
  if (parts.asked !== true && noNewData(coverage, standing)) {
    const error = "No new data since the last run.";
    const skipped = { outcome: "skipped", row: null, asOf: null, error, sent: false } as const;
    return { run: { at: at.toISOString(), ...skipped }, stopped: null, message: false };
  }
  let outcome: Outcome;
  try {
    const found = await outcomeOf(parts, { check, context, coverage });
    // Whoever asks for a run now wants what new data would do.
    outcome = parts.asked === true ? found : onNewData(found, check, standing);
  } catch (error) {
    const why = error instanceof Error ? error.message : "";
    return pause(parts, routine, `Its owner can no longer see what it reads. ${why}`.trim());
  }
  const cron = readableCron(routine.schedule ?? "");
  const situation = {
    options: check.options,
    newData: check.newData !== undefined,
    standing,
    now: at,
    intraday: cron !== undefined && isIntraday(cron),
    failures: (await parts.settings()).failures,
  };
  const decision = decide(situation, outcome);
  return conclude(parts, routine, {
    ...{ context, standing },
    decision: parts.asked === true ? askedFor(decision) : decision,
  });
}

/** What a person's own run sends: a true check, even one the owner was already told of. */
function askedFor(decision: Decision): Decision {
  return decision.kind === "checked" && decision.check.triggered && decision.message === undefined
    ? { ...decision, message: "still_true" }
    : decision;
}

/** Whether its own work starts now, and what that reports is the message (due.ts). */
const startsWork = (source: Checking, decision: Decision): boolean =>
  decision.kind === "checked" && decision.check.triggered && doesWork(source);

async function sendDecision(
  parts: RunParts,
  source: Checking,
  context: Context,
  decision: Decision,
): Promise<Told> {
  if (decision.message === undefined) {
    return { sent: false };
  }
  if (startsWork(source, decision)) {
    return { sent: true };
  }
  const alert = messageAlert(source, decision.state?.state ?? source.state);
  if (decision.kind === "failed") {
    const reason = decision.state?.pausedReason ?? decision.error;
    return send(parts, { alert, kind: decision.message, reason });
  }
  const check = (await readsPersonal(source.check, context)) ? "withheld" : decision.check;
  return send(parts, { alert, kind: decision.message, check, asOf: decision.asOf });
}

/** Sends the run's message if it has one, and changes the routine's state. */
async function conclude(
  parts: RunParts,
  routine: Checking,
  {
    context,
    standing: before,
    decision,
  }: {
    readonly context: Context;
    readonly standing: CheckStanding;
    readonly decision: Decision;
  },
): Promise<CheckResult> {
  const { state } = decision;
  const told = await sendDecision(parts, routine, context, decision);
  const run = recordedRun(decision, parts.at, told);
  const after = afterRun(before, run);
  await parts.store.setStanding(routine.id, { run: parts.run, before, after });
  // One that ends after sending stays active until its message has gone out.
  if (state !== undefined && (told.sent || state.state !== "completed")) {
    await setState(parts, routine, state);
  }
  return { run, stopped: null, message: decision.message !== undefined };
}
