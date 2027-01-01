// Starts the routines that are due (concept/routines.md#schedule-and-guardrails): one look at every
// active routine each minute. Each start is a job with a key made from the
// routine and the time it was due, so a restart or a second process can't start one twice.
import { dueSince, lastDue, oneOffDue, readableCron } from "../schedule/cron.ts";
import { startEach } from "../jobs/due.ts";
import { start, type Jobs } from "../jobs/run.ts";
import { isOver, jobId } from "../jobs/schema.ts";
import { canStart, wantOf, workOf } from "./begin.ts";
import { originOf, turnedTrue, turnIn } from "./history.ts";
import { settleEarlier } from "./look-again.ts";
import { CHECK_JOB, doesWork, usesAi, type Routine } from "./schema.ts";
import type { RoutineStore } from "./store.ts";

export interface DueParts {
  readonly jobs: Jobs;
  readonly store: RoutineStore;
  readonly timezone: string;
  /** Whether chat is on. While it is off, only a routine that runs a task without one starts. */
  readonly chat: boolean;
  readonly report: (error: unknown) => void;
  readonly signal?: AbortSignal | undefined;
}

type Plan = { readonly pause: string } | { readonly key: string } | undefined;

function planOneOff({ id, runAt, lastRun }: Routine, at: Date): Plan {
  if (lastRun?.outcome === "waiting") {
    return undefined;
  }
  switch (runAt === null ? "invalid" : oneOffDue(runAt, at)) {
    case "future":
      return undefined;
    case "invalid":
      return { pause: "Its scheduled time isn't one Dipper can run." };
    case "expired":
      return { pause: "Its scheduled time was more than 7 days ago." };
    case "due":
      return { key: `routine:${id}:once:${runAt ?? ""}` };
  }
}

function planRecurring(routine: Routine, timezone: string, at: Date): Plan {
  const { id, schedule } = routine;
  const cron = schedule === null ? undefined : readableCron(schedule);
  if (cron === undefined) {
    return { pause: `Its schedule, ${schedule ?? ""}, isn't one Dipper can run.` };
  }
  const due = lastDue(cron, timezone, { now: at, since: dueSince(routine) });
  return due && { key: `routine:${id}:${due.toISOString()}` };
}

/** The key of the work that a check's run starts, so nothing starts it twice. */
export const workKey = (routine: string, checkRun: string): string =>
  `routine:${routine}:${checkRun}`;

/** A check that turned true more than once meanwhile starts it once, for the newest time. */
async function planOnCheck(
  { jobs }: DueParts,
  { id, updatedAt }: Routine,
  now: Date,
): Promise<Plan> {
  const run = await turnedTrue(jobs.store, id, { since: new Date(updatedAt), now });
  return run && { key: workKey(id, run.id) };
}

async function planFor(parts: DueParts, routine: Routine, at: Date): Promise<Plan> {
  if (routine.check) {
    return planOnCheck(parts, routine, at);
  }
  const { timezone } = parts;
  return routine.kind === "one_off"
    ? planOneOff(routine, at)
    : planRecurring(routine, timezone, at);
}

async function pause(parts: DueParts, routine: Routine, reason: string, at: Date): Promise<void> {
  const change = { state: "paused", pausedReason: reason, updatedAt: at.toISOString() } as const;
  await parts.store.setState(routine.id, change, routine.updatedAt);
}

/** Whether a turn of the routine's is still going. One that waits for a person doesn't count. */
async function isGoing({ jobs }: DueParts, { id }: Routine): Promise<boolean> {
  const runs = await jobs.store.newest([originOf(id)], 5);
  return runs.some(
    (run) => run.kind !== CHECK_JOB && !isOver(run) && turnIn(run)?.waiting !== true,
  );
}

/** Its run ended without finishing its work, so it must not be taken for due for ever. */
async function giveUp(parts: DueParts, routine: Routine, at: Date): Promise<void> {
  if (routine.kind === "one_off") {
    await pause(parts, routine, "Its run didn't finish.", at);
  }
}

async function attend(parts: DueParts, routine: Routine): Promise<string | undefined> {
  const { jobs } = parts;
  const at = jobs.now();
  const plan = await planFor(parts, routine, at);
  if (plan === undefined) {
    return undefined;
  }
  if ("pause" in plan) {
    await pause(parts, routine, plan.pause, at);
    return undefined;
  }
  const { owner } = routine;
  if (!(await jobs.listed(owner))) {
    await pause(parts, routine, "Its owner is no longer listed in access.yaml.", at);
    return undefined;
  }
  if (await isGoing(parts, routine)) {
    return undefined;
  }
  const { key } = plan;
  const before = await jobs.store.read(jobId(key));
  if (before !== undefined) {
    if (isOver(before)) {
      await giveUp(parts, routine, at);
    }
    return undefined;
  }
  await settleEarlier(jobs, parts.store, routine);
  const by = { person: owner, via: "clock" } as const;
  return start(jobs, by, { ...wantOf(routine, workOf(routine, at)), key });
}

/** Starts each routine that is due, and gives the runs it started. */
export async function startDue(parts: DueParts): Promise<string[]> {
  const routines = await parts.store.list();
  const able = routines.filter(
    (routine) =>
      canStart(routine) &&
      doesWork(routine) &&
      (parts.chat || (!usesAi(routine) && Boolean(routine.task))),
  );
  return startEach(able, async (routine) => attend(parts, routine), parts);
}
