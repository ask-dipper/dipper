// One run of a routine's check, as its owner (concept/alerts.md): whether it has anything new to
// check, what it finds, the message it calls for, and the state that leaves the routine in.
import type { Context } from "../../command.ts";
import { coverageOf } from "../../query/coverage.ts";
import { membersOf } from "../../cube/client.ts";
import { visibleMeta } from "../../cube/request.ts";
import { personalMembers } from "../../cube/personal.ts";
import { CommandError } from "../../errors.ts";
import type { WorkStore } from "../../kernel/store.ts";
import { runCheck, type Covered } from "./check.ts";
import { isIntraday, readableCron, type Quiet } from "../../schedule/cron.ts";
import {
  answered,
  decide,
  recordedRun,
  type CheckMessageKind,
  type Decision,
  type Outcome,
  type ProblemMessageKind,
} from "./decide.ts";
import type { FailureSettings } from "../../client-config/file.ts";
import { checkRuns } from "../history.ts";
import { doesWork, type StoredRoutine } from "../schema.ts";
import type { RoutineStore } from "../store.ts";
import type { CheckResult, CheckRun, Finding, RoutineCheck } from "./schema.ts";

/** Enough of a check's runs to see a week of failures at one run an hour. */
const HISTORY = 250;

/** A routine that watches data. */
export type Checking = StoredRoutine & { readonly check: RoutineCheck };
export const isChecking = <R extends StoredRoutine>(
  routine: R,
): routine is R & { readonly check: RoutineCheck } => Boolean(routine.check);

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
  readonly store: Pick<RoutineStore, "get" | "list" | "setState">;
  readonly work: WorkStore;
  /** The workspace's settings, read on every pass, so a change to them needs no restart. */
  readonly settings: () => Promise<{
    readonly timezone: string;
    readonly quiet: Quiet | undefined;
    readonly failures: FailureSettings;
  }>;
  /** The context a check runs in, as its owner, or undefined when they aren't listed. */
  readonly contextOf: (owner: string) => Promise<Context | undefined>;
  /** Sends a message to the routine's owner. Unset, a message that is due isn't sent. */
  readonly deliver?: (message: AlertMessage, at: Date) => Promise<void>;
  /** Told of a failure that isn't a check's own, such as a message that couldn't be sent. */
  readonly report: (error: unknown) => void;
}

export type RunParts = CheckParts & {
  /** When the run started. */
  readonly at: Date;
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

/** Sends the message, and says whether it went out. A message that can't be sent is reported. */
async function send(parts: RunParts, message: AlertMessage): Promise<boolean> {
  if (parts.deliver === undefined) {
    return false;
  }
  try {
    await parts.deliver(message, parts.at);
    return true;
  } catch (error) {
    parts.report(error);
    return false;
  }
}

/** Whether the query reads a member flagged as personal data. True when Cube can't say. */
async function readsPersonal({ query }: RoutineCheck, context: Context): Promise<boolean> {
  try {
    const meta = await visibleMeta(context);
    const flagged = personalMembers(meta);
    return membersOf(query).some((member) => flagged.has(member));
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
async function setState(parts: RunParts, routine: Checking, state: NewState): Promise<boolean> {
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
  tell = true,
): Promise<CheckResult> {
  const state = { state: "paused", pausedReason: reason } as const;
  if ((await setState(parts, routine, state)) && tell) {
    await send(parts, { kind: "paused", alert: messageAlert(routine, state.state), reason });
  }
  return { run: null, stopped: reason, message: false };
}

/** The coverage of what the check reads, or why it couldn't be read. */
type Coverage = Covered | { readonly error: unknown };

/** Reads the coverage once for the run: it decides whether the check runs, and dates its result. */
async function coverageFor({ query }: RoutineCheck, context: Context): Promise<Coverage> {
  try {
    return { asOf: await coverageOf(context, membersOf(query)) };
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

/** A check that is about to run, with the coverage read for it. */
interface Checked {
  readonly check: RoutineCheck;
  readonly context: Context;
  readonly coverage: Coverage;
}

/** Whether the data the check reads is known to be no newer than at its last run. */
function noNewData(coverage: Coverage, history: readonly CheckRun[]): boolean {
  const last = answered(history)[0];
  // A coverage that couldn't be read skips nothing: the check's run says why.
  return (
    last !== undefined && last.asOf !== null && "asOf" in coverage && coverage.asOf === last.asOf
  );
}

/** Pauses one whose owner has left. Nobody is told. */
export const pauseLeft = async (parts: RunParts, routine: Checking): Promise<CheckResult> =>
  pause(parts, routine, "Its owner is no longer listed in access.yaml.", false);

/** Runs a routine's check, and does what follows from it. The kernel keeps what it gives. */
export async function runRoutineCheck(parts: RunParts, routine: Checking): Promise<CheckResult> {
  const { at } = parts;
  const { check } = routine;
  const context = await parts.contextOf(routine.owner);
  if (context === undefined) {
    return pauseLeft(parts, routine);
  }
  const history = await checkRuns(parts.work, routine.id, HISTORY);
  const coverage = await coverageFor(check, context);
  if (parts.asked !== true && noNewData(coverage, history)) {
    const error = "No new data since the last run.";
    const skipped = { outcome: "skipped", row: null, asOf: null, error, sent: false } as const;
    return { run: { at: at.toISOString(), ...skipped }, stopped: null, message: false };
  }
  let outcome: Outcome;
  try {
    outcome = await outcomeOf(parts, { check, context, coverage });
  } catch (error) {
    const why = error instanceof Error ? error.message : "";
    return pause(parts, routine, `Its owner can no longer see what it reads. ${why}`.trim());
  }
  const cron = readableCron(routine.schedule ?? "");
  const situation = {
    options: check.options,
    history,
    now: at,
    intraday: cron !== undefined && isIntraday(cron),
    failures: (await parts.settings()).failures,
  };
  const decision = decide(situation, outcome);
  return conclude(parts, routine, context, parts.asked === true ? askedFor(decision) : decision);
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
): Promise<boolean> {
  if (decision.message === undefined) {
    return false;
  }
  if (startsWork(source, decision)) {
    return true;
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
  context: Context,
  decision: Decision,
): Promise<CheckResult> {
  const { state } = decision;
  const sent = await sendDecision(parts, routine, context, decision);
  const run = recordedRun(decision, parts.at, sent);
  // One that ends after sending stays active until its message has gone out.
  if (state !== undefined && (sent || state.state !== "completed")) {
    await setState(parts, routine, state);
  }
  return { run, stopped: null, message: decision.message !== undefined };
}
