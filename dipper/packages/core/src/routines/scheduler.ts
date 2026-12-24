// Runs the routines that are due (concept/routines.md#schedule-and-guardrails): one pass over
// every active routine each minute alongside alerts. Routines do not inherit alerts.quiet.
import { nextTrigger } from "../inbox/triggers.ts";
import type { Context } from "../command.ts";
import { dueSince, lastDue, oneOffDue, readableCron } from "../schedule/cron.ts";
import type { RoutineHeld, RoutineRunner, RoutineRunOptions, RoutineStart } from "./runner.ts";
import type { Routine } from "./schema.ts";
import type { RoutineStore } from "./store.ts";
import { lastSummaryOf, recordRoutineOutcome } from "./validate.ts";

export interface RoutineSchedulerParts {
  readonly store: RoutineStore;
  readonly runner: RoutineRunner;
  readonly settings: () => Promise<{ readonly timezone: string }>;
  readonly contextOf: (owner: string) => Promise<Context | undefined>;
  readonly now: () => Date;
  readonly report: (error: unknown) => void;
  readonly signal?: AbortSignal | undefined;
}

type Parts = RoutineSchedulerParts & {
  readonly at: Date;
  readonly timezone: string;
  readonly pending: Map<string, Promise<void>>;
};

type DuePlan =
  | { readonly kind: "skip" }
  | { readonly kind: "pause"; readonly reason: string }
  | {
      readonly kind: "run";
      readonly requestId: string;
      readonly trigger?: RoutineRunOptions["trigger"];
    };

function planOneOff(routine: Routine, at: Date): DuePlan {
  if (routine.lastRun?.outcome === "waiting") {
    return { kind: "skip" };
  }
  const status = routine.runAt === null ? "invalid" : oneOffDue(routine.runAt, at);
  if (status === "future") {
    return { kind: "skip" };
  }
  if (status === "invalid") {
    return { kind: "pause", reason: "Its scheduled time isn't one Dipper can run." };
  }
  if (status === "expired") {
    return { kind: "pause", reason: "Its scheduled time was more than 7 days ago." };
  }
  return { kind: "run", requestId: `routine:${routine.id}:once:${routine.runAt ?? ""}` };
}

function planRecurring(routine: Routine, timezone: string, at: Date): DuePlan {
  const cron = routine.schedule === null ? undefined : readableCron(routine.schedule);
  if (cron === undefined) {
    return {
      kind: "pause",
      reason: `Its schedule, ${routine.schedule ?? ""}, isn't one Dipper can run.`,
    };
  }
  const dueAt = lastDue(cron, timezone, { now: at, since: dueSince(routine) });
  return dueAt === undefined
    ? { kind: "skip" }
    : { kind: "run", requestId: `routine:${routine.id}:${dueAt.toISOString()}` };
}

async function planFor({ store, timezone, at }: Parts, routine: Routine): Promise<DuePlan> {
  if (routine.senders) {
    if (!store.inbox || routine.lastRun?.outcome === "waiting") {
      return { kind: "skip" };
    }
    const trigger = await nextTrigger(store.inbox, routine);
    return trigger
      ? { kind: "run", requestId: `routine:${routine.id}:message:${trigger.message}`, trigger }
      : { kind: "skip" };
  }
  return routine.kind === "one_off"
    ? planOneOff(routine, at)
    : planRecurring(routine, timezone, at);
}

/** Re-reads the routine to confirm no owner edit occurred while earlier work ran. */
async function current(store: RoutineStore, listed: Routine): Promise<Routine | undefined> {
  const latest = await store.get(listed.id);
  return latest?.state === "active" &&
    latest.updatedAt === listed.updatedAt &&
    latest.lastRun?.at === listed.lastRun?.at
    ? latest
    : undefined;
}

async function pauseRoutine(parts: Parts, routine: Routine, reason: string): Promise<void> {
  await parts.store.setState(
    routine.id,
    { state: "paused", pausedReason: reason, updatedAt: parts.at.toISOString() },
    routine.updatedAt,
  );
}

async function attend(parts: Parts, listed: Routine): Promise<boolean> {
  if (listed.state !== "active" || parts.pending.has(listed.id)) {
    return false;
  }
  const plan = await planFor(parts, listed);
  if (plan.kind === "skip") {
    return false;
  }
  const routine = await current(parts.store, listed);
  if (routine === undefined) {
    return false;
  }
  if (plan.kind === "pause") {
    await pauseRoutine(parts, routine, plan.reason);
    return false;
  }
  if ((await parts.contextOf(routine.owner)) === undefined) {
    await pauseRoutine(parts, routine, "Its owner is no longer listed in access.yaml.");
    return false;
  }
  const previousRun = await lastSummaryOf(parts.store, routine);
  if (parts.signal?.aborted === true) {
    return false;
  }
  return startRun(parts, routine, {
    requestId: plan.requestId,
    previousRun,
    trigger: plan.trigger,
    at: parts.at,
  });
}

/** Starts the run and records how it ends. False when chat is off, which leaves the routine due. */
async function startRun(
  parts: Parts,
  routine: Routine,
  options: RoutineRunOptions,
): Promise<boolean> {
  const start = await parts.runner.start(routine, options);
  if ("outcome" in start && start.outcome === "held") {
    await rememberConversation(parts, routine, start.conversation);
    return false;
  }
  if (
    options.trigger &&
    "outcome" in start &&
    start.outcome === "skipped" &&
    ["busy", "question", "followed_run"].includes(start.reason)
  ) {
    return false;
  }
  const settled = recordWhenDone(parts, routine, options, start)
    .catch(parts.report)
    .finally(() => {
      parts.pending.delete(routine.id);
    });
  parts.pending.set(routine.id, settled);
  return true;
}

async function rememberConversation(parts: Parts, routine: Routine, conversation: string | null) {
  if (routine.conversation !== null || conversation === null) {
    return routine;
  }
  await parts.store.setConversation(routine.id, conversation);
  return { ...routine, conversation };
}

async function recordWhenDone(
  parts: Parts,
  routine: Routine,
  options: RoutineRunOptions,
  start: Exclude<RoutineStart, RoutineHeld>,
): Promise<void> {
  const [target, result] = await Promise.all([
    rememberConversation(parts, routine, start.conversation),
    "outcome" in start ? start : start.settled,
  ]);
  await recordRoutineOutcome(parts.store, target, {
    at: parts.at,
    requestId: options.requestId,
    result,
    runner: parts.runner,
  });
  if (options.trigger) {
    await parts.store.inbox?.consumed(routine.id, options.trigger.message);
  }
}

/**
 * Starts each due routine. A scheduling loop supplies a map held across
 * passes so outcomes are recorded as they finish. A one-shot caller waits for its outcomes.
 */
export async function runDueRoutines(
  scheduler: RoutineSchedulerParts,
  inFlight?: Map<string, Promise<void>>,
): Promise<number> {
  const at = scheduler.now();
  const { timezone } = await scheduler.settings();
  const pending = inFlight ?? new Map<string, Promise<void>>();
  const parts: Parts = { ...scheduler, at, timezone, pending };
  let ran = 0;
  for (const listed of await scheduler.store.list()) {
    if (scheduler.signal?.aborted === true) {
      break;
    }
    try {
      ran += (await attend(parts, listed)) ? 1 : 0;
    } catch (error) {
      scheduler.report(error);
    }
  }
  if (inFlight === undefined) {
    await Promise.all(pending.values());
  }
  return ran;
}
