// One run of an alert's check, as its owner (concept/alerts.md): whether it has anything new to
// check, what it finds, the message it calls for, and the state that leaves the alert in.
import type { Context } from "../command.ts";
import { coverageOf } from "../query/coverage.ts";
import { membersOf } from "../cube/client.ts";
import { visibleMeta } from "../cube/request.ts";
import { personalMembers } from "../cube/personal.ts";
import { CommandError } from "../errors.ts";
import { runCheck, type Covered } from "./check.ts";
import { isIntraday, readableCron, type Quiet } from "../schedule/cron.ts";
import {
  answered,
  decide,
  recordedRun,
  type CheckMessageKind,
  type Decision,
  type Outcome,
  type ProblemMessageKind,
} from "./decide.ts";
import type { FailureSettings } from "../client-config/file.ts";
import type { Alert, AlertRun, AlertRunNow, CheckResult } from "./schema.ts";
import type { AlertStore } from "./store.ts";

/** Enough of an alert's runs to see a week of failures at one run an hour. */
const HISTORY = 250;

/** A channel gets a reason or the check's shareable result. Personal values stay in run history. */
export type AlertMessage = {
  readonly alert: Pick<Alert, "id" | "owner" | "name" | "note" | "channel" | "app" | "state">;
} & (
  | { readonly kind: ProblemMessageKind; readonly reason: string }
  | {
      readonly kind: CheckMessageKind;
      readonly check: CheckResult | "withheld";
      readonly asOf: string | null;
    }
);

export interface AlertParts {
  readonly store: AlertStore;
  /** The workspace's settings, read on every pass, so a change to them needs no restart. */
  readonly settings: () => Promise<{
    readonly timezone: string;
    readonly quiet: Quiet | undefined;
    readonly failures: FailureSettings;
  }>;
  /** The context an alert's check runs in, as its owner, or undefined when they aren't listed. */
  readonly contextOf: (owner: string) => Promise<Context | undefined>;
  /** Sends a message to an alert's owner. Unset, a message that is due isn't sent. */
  readonly deliver?: (message: AlertMessage, at: Date) => Promise<void>;
  /** Told of a failure that isn't an alert's own, such as a message that couldn't be sent. */
  readonly report: (error: unknown) => void;
}

export type RunParts = AlertParts & {
  /** When the run started. */
  readonly at: Date;
  /**
   * True when a person asked for this run (alert.run). It then checks data that hasn't changed,
   * and sends whenever the check is true, even if the owner was already told.
   */
  readonly asked?: boolean;
};

/** Leave the query, its filters, and the check SQL out of every channel. */
function messageAlert(
  { id, owner, name, note, channel, app }: Alert,
  state: Alert["state"],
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
async function readsPersonal(alert: Alert, context: Context): Promise<boolean> {
  try {
    const meta = await visibleMeta(context);
    const flagged = personalMembers(meta);
    return membersOf(alert.query).some((member) => flagged.has(member));
  } catch (error) {
    if (error instanceof CommandError) {
      return true;
    }
    throw error;
  }
}

/**
 * Sets the state of the alert the pass read, and says whether it did. An alert its owner changed
 * since then keeps their change, and one that is off stays as it is.
 */
async function setState(parts: RunParts, alert: Alert, state: NewState): Promise<boolean> {
  if (alert.state !== "active") {
    return false;
  }
  const change = { ...state, updatedAt: parts.at.toISOString() };
  return parts.store.setState(alert.id, change, alert.updatedAt);
}

type NewState = Pick<Alert, "state" | "pausedReason">;

/** Pauses the alert for a reason Dipper gives, and tells its owner when there is one to tell. */
export async function pause(
  parts: RunParts,
  alert: Alert,
  reason: string,
  tell = true,
): Promise<AlertRunNow> {
  const state = { state: "paused", pausedReason: reason } as const;
  if ((await setState(parts, alert, state)) && tell) {
    await send(parts, { kind: "paused", alert: messageAlert(alert, state.state), reason });
  }
  return { run: undefined, stopped: reason, message: false };
}

/** The coverage of what the alert's check reads, or why it couldn't be read. */
type Coverage = Covered | { readonly error: unknown };

/** Reads the coverage once for the run: it decides whether the check runs, and dates its result. */
async function coverageFor(alert: Alert, context: Context): Promise<Coverage> {
  try {
    return { asOf: await coverageOf(context, membersOf(alert.query)) };
  } catch (error) {
    // Not handled here: the check's run fails with it (outcomeOf).
    return { error };
  }
}

/** What the check finds, as its owner. A failure is the run's outcome, not the pass's. */
async function outcomeOf(parts: RunParts, checked: Checked): Promise<Outcome> {
  const { alert, context, coverage } = checked;
  try {
    if ("error" in coverage) {
      // The check can't say how complete its data is, so the run fails as the read did.
      throw coverage.error;
    }
    const { result, asOf } = await runCheck(context, alert, coverage);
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

/** An alert whose check is about to run, with the coverage read for it. */
interface Checked {
  readonly alert: Alert;
  readonly context: Context;
  readonly coverage: Coverage;
}

/** Whether the data the check reads is known to be no newer than at its last run. */
function noNewData(coverage: Coverage, history: readonly AlertRun[]): boolean {
  const last = answered(history)[0];
  // A coverage that couldn't be read skips nothing: the check's run says why.
  return (
    last !== undefined && last.asOf !== null && "asOf" in coverage && coverage.asOf === last.asOf
  );
}

/** Pauses one whose owner has left. Nobody is told. */
export const pauseLeft = async (parts: RunParts, alert: Alert): Promise<AlertRunNow> =>
  pause(parts, alert, "Its owner is no longer listed in access.yaml.", false);

/** Runs one alert: its check and what follows from it. The kernel keeps what it gives. */
export async function runAlert(parts: RunParts, alert: Alert): Promise<AlertRunNow> {
  const { store, at } = parts;
  const context = await parts.contextOf(alert.owner);
  if (context === undefined) {
    return pauseLeft(parts, alert);
  }
  const history = await store.runs(alert.id, HISTORY);
  const coverage = await coverageFor(alert, context);
  if (parts.asked !== true && noNewData(coverage, history)) {
    const error = "No new data since the last run.";
    const skipped = { outcome: "skipped", row: null, asOf: null, error, sent: false } as const;
    const run = { at: at.toISOString(), ...skipped };
    return { run, stopped: undefined, message: false };
  }
  let outcome: Outcome;
  try {
    outcome = await outcomeOf(parts, { alert, context, coverage });
  } catch (error) {
    const why = error instanceof Error ? error.message : "";
    return pause(parts, alert, `Its owner can no longer see what it reads. ${why}`.trim());
  }
  const cron = readableCron(alert.schedule);
  const situation = {
    alert,
    history,
    now: at,
    intraday: cron !== undefined && isIntraday(cron),
    failures: (await parts.settings()).failures,
  };
  const decision = decide(situation, outcome);
  return conclude(parts, alert, context, parts.asked === true ? askedFor(decision) : decision);
}

/** What a person's own run sends: a true check, even one the owner was already told of. */
function askedFor(decision: Decision): Decision {
  return decision.kind === "checked" && decision.check.triggered && decision.message === undefined
    ? { ...decision, message: "still_true" }
    : decision;
}

async function sendDecision(
  parts: RunParts,
  source: Alert,
  context: Context,
  decision: Decision,
): Promise<boolean> {
  if (decision.message === undefined) {
    return false;
  }
  const alert = messageAlert(source, decision.state?.state ?? source.state);
  if (decision.kind === "failed") {
    const reason = decision.state?.pausedReason ?? decision.error;
    return send(parts, { alert, kind: decision.message, reason });
  }
  const check = (await readsPersonal(source, context)) ? "withheld" : decision.check;
  return send(parts, { alert, kind: decision.message, check, asOf: decision.asOf });
}

/** Sends the run's message if it has one, and changes the alert's state. */
async function conclude(
  parts: RunParts,
  alert: Alert,
  context: Context,
  decision: Decision,
): Promise<AlertRunNow> {
  const { state } = decision;
  const sent = await sendDecision(parts, alert, context, decision);
  const run = recordedRun(decision, parts.at, sent);
  // An alert that expires after sending stays active until its message has gone out.
  if (state !== undefined && (sent || state.state !== "expired")) {
    await setState(parts, alert, state);
  }
  return { run, stopped: undefined, message: decision.message !== undefined };
}
