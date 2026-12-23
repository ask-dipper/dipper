// Recurring routine failure and busy-wait pause rules (concept/routines.md#schedule-and-guardrails).
import { limitMessage, type LimitReached } from "../usage/caps.ts";
import type { RoutineLimit, RoutineSkipReason, RoutineWait } from "./runner.ts";
import type { Routine, RoutineRun } from "./schema.ts";

// Run history keeps the message. These exact strings also identify past waits for the 7-day rule.
const WAITING_MESSAGES: Readonly<Record<RoutineWait, string>> = {
  busy: "Skipped while the conversation is busy.",
  question: "Skipped while waiting on an open confirmation or question.",
  followed_run: "Skipped while waiting on a followed run.",
};
const WAITING_SKIP_ERRORS = new Set(Object.values(WAITING_MESSAGES));

/** Which limit each skip at one is about. */
const LIMITS: Readonly<Record<RoutineLimit, LimitReached>> = {
  ceiling: "workspace",
  host_limit: "host",
  person_limit: "person",
};

/** Whether the run was skipped at a limit, and not to wait. */
export function isLimit(reason: RoutineSkipReason): reason is RoutineLimit {
  return Object.hasOwn(LIMITS, reason);
}

/** The reason a run that this limit stops is skipped for. */
export const SKIPPED_AT: Readonly<Record<LimitReached, RoutineLimit>> = {
  workspace: "ceiling",
  host: "host_limit",
  person: "person_limit",
};

/** The same explanation goes in run history and the reply to a manual run. */
export function skipMessage(reason: RoutineSkipReason): string {
  return isLimit(reason) ? limitMessage(LIMITS[reason]) : WAITING_MESSAGES[reason];
}

const DAY_MS = 24 * 60 * 60 * 1000;
const INTRADAY_FAILURES = 3;
const DAILY_FAILURES = 2;
const PAUSE_AFTER_DAYS = 7;

interface RoutinePauseDecision {
  readonly reason: string;
  readonly postNote: boolean;
}

interface RoutinePauseInput {
  readonly routine: Pick<Routine, "updatedAt">;
  /** Prior runs of this routine, newest first, before `run`. */
  readonly history: readonly RoutineRun[];
  readonly run: RoutineRun;
  readonly at: Date;
  readonly intraday: boolean;
  readonly fatal: boolean;
}

function isWaitingSkip(run: Pick<RoutineRun, "outcome" | "error">): boolean {
  return run.outcome === "skipped" && run.error !== null && WAITING_SKIP_ERRORS.has(run.error);
}

function consecutiveFailuresPause(
  recent: readonly RoutineRun[],
  run: RoutineRun,
  intraday: boolean,
): RoutinePauseDecision | undefined {
  if (run.outcome !== "failed") {
    return undefined;
  }
  let priorFailures = 0;
  for (const entry of recent) {
    if (entry.outcome === "skipped" || entry.outcome === "waiting") {
      continue;
    }
    if (entry.outcome !== "failed") {
      break;
    }
    priorFailures += 1;
  }
  const count = priorFailures + 1;
  const limit = intraday ? INTRADAY_FAILURES : DAILY_FAILURES;
  if (count < limit) {
    return undefined;
  }
  return {
    reason: `Failed ${String(count)} times in a row. Last error: ${run.error ?? "The routine failed."}`,
    postNote: true,
  };
}

function unbrokenStreak(recent: readonly RoutineRun[]): RoutineRun[] {
  const streak: RoutineRun[] = [];
  for (const entry of recent) {
    if (entry.outcome === "ran" || entry.outcome === "quiet") {
      break;
    }
    if (entry.outcome === "failed" || isWaitingSkip(entry)) {
      streak.push(entry);
    }
  }
  return streak;
}

function sevenDayPause(
  recent: readonly RoutineRun[],
  run: RoutineRun,
  at: Date,
): RoutinePauseDecision | undefined {
  if (run.outcome !== "failed" && !isWaitingSkip(run)) {
    return undefined;
  }
  const streak = unbrokenStreak(recent);
  const oldest = streak.at(-1);
  if (oldest === undefined) {
    return undefined;
  }
  if (at.getTime() - new Date(oldest.at).getTime() < PAUSE_AFTER_DAYS * DAY_MS) {
    return undefined;
  }
  const allWaiting = run.outcome === "skipped" && streak.every(isWaitingSkip);
  return {
    reason: allWaiting
      ? "Paused after 7 days while waiting on an open confirmation or active run."
      : "Paused after 7 days of consecutive failures or waiting runs.",
    postNote: true,
  };
}

/**
 * Decides whether a completed recurring routine run should pause the routine:
 * fatal errors pause silently (no extra note), otherwise 3 consecutive intraday failures,
 * 2 daily/slower failures, or 7 days of consecutive failures or waiting-skips pause with a note.
 */
export function decideRoutinePause({
  routine,
  history,
  run,
  at,
  intraday,
  fatal,
}: RoutinePauseInput): RoutinePauseDecision | undefined {
  if (run.outcome === "failed" && fatal) {
    return { reason: run.error ?? "The routine couldn't run.", postNote: false };
  }
  const recent = history.filter((entry) => entry.at >= routine.updatedAt);
  return consecutiveFailuresPause(recent, run, intraday) ?? sevenDayPause(recent, run, at);
}
