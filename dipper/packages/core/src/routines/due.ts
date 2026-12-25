// Starts the routines that are due (concept/routines.md#schedule-and-guardrails): one look at every
// active routine each minute. Each start is a run of the kernel's with a key made from the
// routine and the time it was due, so a restart or a second process can't start one twice.
import { turnedTrue } from "../alerts/history.ts";
import type { AlertStore } from "../alerts/store.ts";
import { nextTrigger } from "../inbox/triggers.ts";
import { dueSince, lastDue, oneOffDue, readableCron } from "../schedule/cron.ts";
import { runId, start } from "../kernel/runs.ts";
import { isAsking, isOver, type Run } from "../kernel/schema.ts";
import type { WorkStore } from "../kernel/store.ts";
import type { Kernel } from "../kernel/types.ts";
import { startEach } from "../tasks/due.ts";
import { memoOf, originOf } from "./history.ts";
import { PLAIN_TASK, ROUTINE_TASK, type Routine, type RoutineWork } from "./schema.ts";
import type { RoutineStore } from "./store.ts";

export interface DueParts {
  readonly kernel: Kernel;
  readonly store: RoutineStore;
  readonly alerts: Pick<AlertStore, "get">;
  readonly timezone: string;
  /** Whether chat is on. While it is off, only a routine that runs a task without one starts. */
  readonly chat: boolean;
  readonly report: (error: unknown) => void;
  readonly signal?: AbortSignal | undefined;
}

type Plan =
  | { readonly pause: string }
  | {
      readonly key: string;
      readonly message?: string;
      /** The time it was due, for one that runs at a time. */
      readonly due?: string | undefined;
    }
  | undefined;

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
      return { key: `routine:${id}:once:${runAt ?? ""}`, due: runAt ?? undefined };
  }
}

function planRecurring(routine: Routine, timezone: string, at: Date): Plan {
  const { id, schedule } = routine;
  const cron = schedule === null ? undefined : readableCron(schedule);
  if (cron === undefined) {
    return { pause: `Its schedule, ${schedule ?? ""}, isn't one Dipper can run.` };
  }
  const due = lastDue(cron, timezone, { now: at, since: dueSince(routine) });
  return due && { key: `routine:${id}:${due.toISOString()}`, due: due.toISOString() };
}

/** An alert that turned true more than once meanwhile starts it once, for the newest time. */
async function planOnAlert(
  { kernel, alerts }: DueParts,
  routine: Routine,
  alert: string,
): Promise<Plan> {
  if ((await alerts.get(alert)) === undefined) {
    return { pause: "The alert that starts it was removed." };
  }
  const run = await turnedTrue(kernel.store, alert, dueSince(routine));
  return run && { key: `routine:${routine.id}:${run.id}` };
}

async function planFor(parts: DueParts, routine: Routine, at: Date): Promise<Plan> {
  const { store, timezone } = parts;
  if (typeof routine.alert === "string") {
    return planOnAlert(parts, routine, routine.alert);
  }
  if (routine.senders) {
    if (store.inbox === undefined || routine.lastRun?.outcome === "waiting") {
      return undefined;
    }
    const message = (await nextTrigger(store.inbox, routine))?.message;
    return message === undefined
      ? undefined
      : { key: `routine:${routine.id}:message:${message}`, message };
  }
  return routine.kind === "one_off"
    ? planOneOff(routine, at)
    : planRecurring(routine, timezone, at);
}

async function pause(parts: DueParts, routine: Routine, reason: string, at: Date): Promise<void> {
  const change = { state: "paused", pausedReason: reason, updatedAt: at.toISOString() } as const;
  await parts.store.setState(routine.id, change, routine.updatedAt);
}

/** Whether a step of a workflow under it waits for a person. */
async function asksUnder(store: WorkStore, { id, task }: Run): Promise<boolean> {
  const children = task === ROUTINE_TASK ? [] : await store.children(id);
  const asks = await Promise.all(
    children.map(async (child) => isAsking(child) || asksUnder(store, child)),
  );
  return asks.includes(true);
}

/** Whether a run of the routine's is still going. One that waits for a person doesn't count. */
async function isGoing({ kernel: { store } }: DueParts, { id }: Routine): Promise<boolean> {
  const open = (await store.newest([originOf(id)], 5)).filter(
    (run) => run.parent === null && !isOver(run) && !run.stuck && memoOf(run)?.waiting !== true,
  );
  const asks = await Promise.all(open.map(async (run) => asksUnder(store, run)));
  return asks.includes(false);
}

/** Its run ended without finishing its work, so it must not be taken for due for ever. */
async function giveUp(
  parts: DueParts,
  routine: Routine,
  message: string | undefined,
  at: Date,
): Promise<void> {
  if (message !== undefined) {
    await parts.store.inbox?.consumed(routine.id, message);
  } else if (routine.kind === "one_off") {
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
  const { key, message, due } = plan;
  const before = await kernel.store.read(runId(key));
  if (before !== undefined) {
    if (isOver(before)) {
      await giveUp(parts, routine, message, at);
    }
    return undefined;
  }
  const input: RoutineWork = {
    ...{ routine: id, at: at.toISOString() },
    ...(message === undefined ? {} : { message }),
    ...(due === undefined ? {} : { due }),
  };
  const by = { person: owner, via: "clock" } as const;
  return start(kernel, by, {
    task: routine.task ? PLAIN_TASK : ROUTINE_TASK,
    input,
    key,
    origin: originOf(id),
  });
}

/** Starts each routine that is due, and gives the runs it started. */
export async function startDue(parts: DueParts): Promise<string[]> {
  const routines = await parts.store.list();
  const able = routines.filter(
    ({ state, task }) => state === "active" && (parts.chat || Boolean(task)),
  );
  return startEach(able, async (routine) => attend(parts, routine), parts);
}
