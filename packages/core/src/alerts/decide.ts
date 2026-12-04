// What an alert does with a run of its check (concept/alerts.md#sending, #failed-runs): whether a
// message goes out, and whether the alert expires or pauses. It reads only the alert, its past
// runs, and the clock, so the same run always ends the same way.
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

/** Why a message goes to an alert's owner. */
export type MessageKind = "triggered" | "still_true" | "cleared" | "failing" | "paused";

/** What a run found: the check's result, or why it had none. */
export type Outcome =
  | { readonly kind: "checked"; readonly check: CheckResult; readonly asOf: string | null }
  | { readonly kind: "failed"; readonly error: string };

export interface Decision {
  readonly run: AlertRun;
  readonly message?: MessageKind | undefined;
  /** The alert's new state, when the run changes it. */
  readonly state?: Pick<Alert, "state" | "pausedReason">;
}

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

function checked(situation: Situation, { check, asOf }: Outcome & { kind: "checked" }): Decision {
  const { alert, history, now } = situation;
  const before = wasTrue(history);
  const run = { at: now.toISOString(), row: check.row, asOf, error: null };
  if (!check.triggered) {
    const message = before && alert.options.notifyWhenClear === true ? "cleared" : undefined;
    return {
      run: { ...run, outcome: "false", sent: message !== undefined },
      message,
    };
  }
  if (!told(history)) {
    return {
      run: { ...run, outcome: "true", sent: true },
      message: "triggered",
      ...(alert.options.expireAfterSending === true
        ? { state: { state: "expired", pausedReason: null } }
        : {}),
    };
  }
  const remind = reminderDue(situation);
  return {
    run: { ...run, outcome: "true", sent: remind },
    ...(remind ? { message: "still_true" } : {}),
  };
}

/** The failed runs in a row before this one, newest first. A skipped run doesn't end the row. */
function failedBefore(history: readonly AlertRun[]): AlertRun[] {
  const ran = history.filter(({ outcome }) => outcome !== "skipped");
  const end = ran.findIndex(({ outcome }) => outcome !== "failed");
  return end === -1 ? ran : ran.slice(0, end);
}

function failed(situation: Situation, error: string): Decision {
  const { history, now, intraday, failures } = situation;
  const before = failedBefore(history);
  const first = before.at(-1);
  const run = { at: now.toISOString(), outcome: "failed", row: null, asOf: null, error } as const;
  const days = failures.pauseAfterDays;
  if (first !== undefined && now.getTime() - new Date(first.at).getTime() >= days * DAY_MS) {
    return {
      run: { ...run, sent: true },
      message: "paused",
      state: {
        state: "paused",
        pausedReason: `Its check failed on every run for ${String(days)} days. The last failure: ${error}`,
      },
    };
  }
  const tell = before.length + 1 === (intraday ? failures.intraday : failures.daily);
  return { run: { ...run, sent: tell }, ...(tell ? { message: "failing" } : {}) };
}

/** Decides what a run does. */
export function decide(situation: Situation, outcome: Outcome): Decision {
  return outcome.kind === "checked"
    ? checked(situation, outcome)
    : failed(situation, outcome.error);
}
