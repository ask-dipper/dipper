// What a run of an alert's check calls for (concept/alerts.md#sending, #failed-runs).
// The scheduler records whether a requested message actually went out.
import type { Alert, AlertRun, CheckResult } from "./schema.ts";

/** How many failed runs in a row the owner hears about, and when failing pauses an alert. */
export interface FailureSettings {
  /** For an alert that runs more than once a day. */
  readonly intraday: number;
  /** For a daily or slower alert. */
  readonly daily: number;
  readonly pauseAfterDays: number;
}

export const DEFAULT_FAILURES: FailureSettings = { intraday: 3, daily: 2, pauseAfterDays: 7 };

export type CheckMessageKind = "triggered" | "still_true" | "cleared";
export type ProblemMessageKind = "failing" | "paused";

/** What a run found: the check's result, or why it had none. */
interface Checked {
  readonly kind: "checked";
  readonly check: CheckResult;
  readonly asOf: string | null;
}
interface Failed {
  readonly kind: "failed";
  /** Why, for the owner's own run history. */
  readonly error: string;
  /** Why, in words an email and an admin may see: `error` can quote a value the check read. */
  readonly reason: string;
}
export type Outcome = Checked | Failed;

/** A check can expire an alert after sending. Only failures can pause it. */
export type Decision =
  | (Checked & {
      readonly message: CheckMessageKind | undefined;
      readonly state?: { readonly state: "expired"; readonly pausedReason: null };
    })
  | (Failed & {
      readonly message: ProblemMessageKind | undefined;
      readonly state?: { readonly state: "paused"; readonly pausedReason: string };
    });

export interface Situation {
  readonly alert: Pick<Alert, "options">;
  /** The alert's earlier runs, newest first. */
  readonly history: readonly AlertRun[];
  readonly now: Date;
  /** Whether the alert runs more than once a day. */
  readonly intraday: boolean;
  readonly failures: FailureSettings;
}

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** The runs that had an answer, newest first. Skipped and failed runs have none. */
export function answered(history: readonly AlertRun[]): AlertRun[] {
  return history.filter(({ outcome }) => outcome === "true" || outcome === "false");
}

/** Whether the check was true the last time it had an answer. */
function wasTrue(history: readonly AlertRun[]): boolean {
  return answered(history)[0]?.outcome === "true";
}

/**
 * Whether the owner was told of the turn to true the check is still in. False when its message
 * couldn't be sent, so the next true run sends it.
 */
function told(history: readonly AlertRun[]): boolean {
  const runs = answered(history);
  const end = runs.findIndex(({ outcome }) => outcome === "false");
  return (end === -1 ? runs : runs.slice(0, end)).some(({ sent }) => sent);
}

/** Whether a true check that was already true is due its reminder. */
function reminderDue({ alert, history, now }: Situation): boolean {
  const every = alert.options.repeatEveryHours;
  const last = history.find(({ outcome, sent }) => outcome === "true" && sent);
  return (
    every !== undefined &&
    last !== undefined &&
    now.getTime() - new Date(last.at).getTime() >= every * HOUR_MS
  );
}

function checked(situation: Situation, outcome: Checked): Decision {
  const { alert, history } = situation;
  if (!outcome.check.triggered) {
    const clear = alert.options.notifyWhenClear === true && wasTrue(history);
    return { ...outcome, message: clear ? "cleared" : undefined };
  }
  if (!told(history)) {
    return {
      ...outcome,
      message: "triggered",
      ...(alert.options.expireAfterSending === true
        ? { state: { state: "expired", pausedReason: null } }
        : {}),
    };
  }
  return { ...outcome, message: reminderDue(situation) ? "still_true" : undefined };
}

/** The failed runs in a row before this one, newest first. A skipped run doesn't end the row. */
function failedBefore(history: readonly AlertRun[]): AlertRun[] {
  const ran = history.filter(({ outcome }) => outcome !== "skipped");
  const end = ran.findIndex(({ outcome }) => outcome !== "failed");
  return end === -1 ? ran : ran.slice(0, end);
}

function failed(situation: Situation, outcome: Failed): Decision {
  const { history, now, intraday, failures } = situation;
  const before = failedBefore(history);
  const first = before.at(-1);
  const days = failures.pauseAfterDays;
  if (first !== undefined && now.getTime() - new Date(first.at).getTime() >= days * DAY_MS) {
    const reason = `Its check failed on every run for ${String(days)} days. The last failure: ${outcome.reason}`;
    return {
      ...outcome,
      message: "paused",
      state: { state: "paused", pausedReason: reason },
    };
  }
  const tell = before.length + 1 === (intraday ? failures.intraday : failures.daily);
  return { ...outcome, message: tell ? "failing" : undefined };
}

/** Decides what a run does. */
export function decide(situation: Situation, outcome: Outcome): Decision {
  return outcome.kind === "checked" ? checked(situation, outcome) : failed(situation, outcome);
}

/** A run enters history only once delivery has been attempted or ruled out. */
export function recordedRun(outcome: Outcome, at: Date, sent: boolean): AlertRun {
  const common = { at: at.toISOString(), sent };
  if (outcome.kind === "failed") {
    return { ...common, outcome: "failed", row: null, asOf: null, error: outcome.error };
  }
  const { check, asOf } = outcome;
  return {
    ...common,
    outcome: check.triggered ? "true" : "false",
    row: check.row,
    asOf,
    error: null,
  };
}
