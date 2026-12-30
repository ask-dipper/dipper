// What a run of a routine's check calls for (concept/alerts.md#sending, #failed-runs).
// The scheduler records whether a requested message actually went out.
import type { FailureSettings } from "../../client-config/file.ts";
import { failedForDays } from "../../schedule/failing.ts";
import type { CheckRun, CheckStanding, Finding, RoutineCheck } from "./schema.ts";

export type CheckMessageKind = "triggered" | "new_data" | "still_true" | "cleared";
export type ProblemMessageKind = "failing" | "paused";

/** What a run found: the check's result, or why it had none. */
interface Checked {
  readonly kind: "checked";
  readonly check: Finding;
  readonly asOf: string | null;
}
interface Failed {
  readonly kind: "failed";
  readonly error: string;
}
export type Outcome = Checked | Failed;

/** A check can end its routine after sending. Only failures can pause it. */
export type Decision =
  | (Checked & {
      readonly message: CheckMessageKind | undefined;
      readonly state?: { readonly state: "completed"; readonly pausedReason: null };
    })
  | (Failed & {
      readonly message: ProblemMessageKind | undefined;
      readonly state?: { readonly state: "paused"; readonly pausedReason: string };
    });

export interface Situation {
  readonly options: RoutineCheck["options"];
  /** Whether the check is true each time new data comes in, so every true run is news. */
  readonly newData: boolean;
  /** Where the check stood before this run. */
  readonly standing: CheckStanding;
  readonly now: Date;
  /** Whether the check runs more than once a day. */
  readonly intraday: boolean;
  readonly failures: FailureSettings;
}

const HOUR_MS = 60 * 60 * 1000;

/** Whether a true check whose owner was told is due its reminder. */
function reminderDue({ options, standing, now }: Situation): boolean {
  const every = options.repeatEveryHours;
  return (
    every !== undefined &&
    standing.toldAt !== null &&
    now.getTime() - new Date(standing.toldAt).getTime() >= every * HOUR_MS
  );
}

function checked(situation: Situation, outcome: Checked): Decision {
  const { options, standing, newData } = situation;
  if (!outcome.check.triggered) {
    const clear = options.notifyWhenClear === true && standing.answer === "true";
    return { ...outcome, message: clear ? "cleared" : undefined };
  }
  // A message that couldn't be sent told nobody, so the next true run sends it.
  if (newData || standing.toldAt === null) {
    return {
      ...outcome,
      message: newData ? "new_data" : "triggered",
      ...(options.expireAfterSending === true
        ? { state: { state: "completed", pausedReason: null } }
        : {}),
    };
  }
  return { ...outcome, message: reminderDue(situation) ? "still_true" : undefined };
}

function failed(situation: Situation, outcome: Failed): Decision {
  const { standing, now, intraday, failures } = situation;
  const { failing } = standing;
  const days = failures.pauseAfterDays;
  if (failing !== null && failedForDays(failing, now, days)) {
    const reason = `Its check failed on every run for ${String(days)} days. The last failure: ${outcome.error}`;
    return {
      ...outcome,
      message: "paused",
      state: { state: "paused", pausedReason: reason },
    };
  }
  const tell = (failing?.count ?? 0) + 1 === (intraday ? failures.intraday : failures.daily);
  return { ...outcome, message: tell ? "failing" : undefined };
}

/** Decides what a run does. */
export function decide(situation: Situation, outcome: Outcome): Decision {
  return outcome.kind === "checked" ? checked(situation, outcome) : failed(situation, outcome);
}

/** Whether a run's message went out, and why one that was due didn't. */
export type Told = Pick<CheckRun, "sent" | "unsent">;

/** A run enters history only once delivery has been attempted or ruled out. */
export function recordedRun(outcome: Outcome, at: Date, told: Told): CheckRun {
  const common = { at: at.toISOString(), ...told };
  if (outcome.kind === "failed") {
    return { ...common, outcome: "failed", row: null, asOf: null, error: outcome.error };
  }
  const { check, asOf } = outcome;
  return {
    ...common,
    outcome: check.triggered ? "true" : "false",
    row: check.row,
    columns: check.columns,
    asOf,
    error: null,
  };
}
