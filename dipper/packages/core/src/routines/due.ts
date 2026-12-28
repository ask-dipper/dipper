// Starts the routines that are due (concept/routines.md#schedule-and-guardrails): one look at every
// active routine each minute. Each start is a run of the kernel's with a key made from the
// routine and the time it was due, so a restart or a second process can't start one twice.
import { dueSince, lastDue, oneOffDue, readableCron } from "../schedule/cron.ts";
import { runId, start } from "../kernel/runs.ts";
import { isOver } from "../kernel/schema.ts";
import type { Kernel } from "../kernel/types.ts";
import { startEach } from "../tasks/due.ts";
import { canStart } from "./begin.ts";
import { memoOf, originOf, turnedTrue } from "./history.ts";
import { routineNotice } from "./notice.ts";
import { settleEarlier } from "./look-again.ts";
import {
  CHECK_TASK,
  doesWork,
  PLAIN_TASK,
  ROUTINE_TASK,
  usesAi,
  type Routine,
  type RoutineWork,
} from "./schema.ts";
import type { RoutineStore } from "./store.ts";

export interface DueParts {
  readonly kernel: Kernel;
  readonly store: RoutineStore;
  readonly timezone: string;
  /** Whether chat is on. While it is off, only a routine that runs a task without one starts. */
  readonly chat: boolean;
  readonly report: (error: unknown) => void;
  readonly signal?: AbortSignal | undefined;
  /** Why a sign-in someone lent the routine no longer works. */
  readonly lenderGone?: (routine: Routine) => Promise<string | undefined>;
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
async function planOnCheck({ kernel }: DueParts, { id, updatedAt }: Routine): Promise<Plan> {
  const run = await turnedTrue(kernel.store, id, new Date(updatedAt));
  return run && { key: workKey(id, run.id) };
}

async function planFor(parts: DueParts, routine: Routine, at: Date): Promise<Plan> {
  if (routine.check) {
    return planOnCheck(parts, routine);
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
async function isGoing({ kernel }: DueParts, { id }: Routine): Promise<boolean> {
  const runs = await kernel.store.newest([originOf(id)], 5);
  return runs.some(
    (run) => run.task !== CHECK_TASK && !isOver(run) && !run.stuck && memoOf(run)?.waiting !== true,
  );
}

/** Its run ended without finishing its work, so it must not be taken for due for ever. */
async function giveUp(parts: DueParts, routine: Routine, at: Date): Promise<void> {
  if (routine.kind === "one_off") {
    await pause(parts, routine, "Its run didn't finish.", at);
  }
}

async function attend(parts: DueParts, routine: Routine): Promise<string | undefined> {
  const { kernel } = parts;
  const at = kernel.now();
  const plan = await planFor(parts, routine, at);
  if (plan === undefined) {
    return undefined;
  }
  if ("pause" in plan) {
    await pause(parts, routine, plan.pause, at);
    return undefined;
  }
  const { id, owner } = routine;
  if ((await kernel.person(owner)) === undefined) {
    await pause(parts, routine, "Its owner is no longer listed in access.yaml.", at);
    return undefined;
  }
  if (await isGoing(parts, routine)) {
    return undefined;
  }
  const gone = await parts.lenderGone?.(routine);
  if (gone !== undefined) {
    await pause(parts, routine, gone, at);
    const run = { at: at.toISOString(), outcome: "failed", summary: null, error: gone } as const;
    const told = { ...run, conversation: routine.conversation, costUsd: null };
    await routineNotice(parts.store, routine, told, plan.key);
    return undefined;
  }
  const { key } = plan;
  const before = await kernel.store.read(runId(key));
  if (before !== undefined) {
    if (isOver(before)) {
      await giveUp(parts, routine, at);
    }
    return undefined;
  }
  await settleEarlier(kernel, parts.store, routine);
  const input: RoutineWork = {
    ...{ routine: id, at: at.toISOString() },
  };
  const by = { person: owner, via: "clock" } as const;
  return start(kernel, by, {
    task: usesAi(routine) ? ROUTINE_TASK : PLAIN_TASK,
    input,
    key,
    origin: originOf(id),
  });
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
