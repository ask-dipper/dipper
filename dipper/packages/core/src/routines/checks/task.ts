// The kernel's task that runs a routine's check (concept/alerts.md#schedule), and what starts it: the
// minute's look for checks that are due, and a person who asks for one now.
import { Value } from "typebox/value";
import { runId, start } from "../../kernel/runs.ts";
import { isOver } from "../../kernel/schema.ts";
import { advance } from "../../kernel/steps.ts";
import type { WorkStore } from "../../kernel/store.ts";
import {
  defineTask,
  Refused,
  type Call,
  type Caller,
  type Kernel,
  type Task,
} from "../../kernel/types.ts";
import { dueSince, inQuiet, lastDue, readableCron } from "../../schedule/cron.ts";
import { startEach } from "../../tasks/due.ts";
import { routineParts } from "../begin.ts";
import { goingChecks, originOf } from "../history.ts";
import { CHECK_TASK, type Routine, type RoutineWork, type StoredRoutine } from "../schema.ts";
import {
  isChecking,
  pause,
  pauseLeft,
  runRoutineCheck,
  type Checking,
  type CheckParts,
  type RunParts,
} from "./run.ts";
import { CheckResult } from "./schema.ts";

/** How long a run waits for an earlier one of the same routine. */
const TURN_MS = 1000;

/** Whether an earlier run of the check still goes. They take turns, so none sends what one sent. */
async function mustWait(work: WorkStore, routine: string, { id }: Call): Promise<boolean> {
  const all = await goingChecks(work, routine);
  const mine = all.find((run) => run.id === id);
  const rank = ({ created, id: key }: { created: string; id: string }) => `${created} ${key}`;
  return mine !== undefined && all.some((run) => rank(run) < rank(mine));
}

/** Its owner turned it off or changed it since it was due, so it waits for its next time. */
const overtaken = ({ state, updatedAt }: StoredRoutine, at: Date): boolean =>
  state !== "active" || new Date(updatedAt) > at;

/** A pause notice needs the same work record as a scheduled check. Manual runs ignore the schedule. */
async function runOrPause(parts: RunParts, routine: Checking): Promise<CheckResult> {
  if (parts.asked !== true && readableCron(routine.schedule ?? "") === undefined) {
    const schedule = routine.schedule ?? "";
    return pause(parts, routine, `Its schedule, ${schedule}, isn't one Dipper can run.`);
  }
  return runRoutineCheck(parts, routine);
}

export function checkTask(parts: CheckParts): Task {
  const { store, work } = parts;
  return defineTask({
    name: CHECK_TASK,
    ...routineParts(store),
    output: CheckResult,
    run: async ({ routine: id, at: started, manual: asked = false }, call) => {
      if (await mustWait(work, id, call)) {
        return { wait: { until: new Date(call.now.getTime() + TURN_MS) } };
      }
      const routine = await store.get(id);
      if (routine === undefined || !isChecking(routine)) {
        throw new Refused("The routine was removed.");
      }
      const at = new Date(started);
      if (!asked && overtaken(routine, at)) {
        return { result: { run: null, stopped: null, message: false }, outcome: "changed" };
      }
      const result = await runOrPause({ ...parts, at, asked }, routine);
      return { result, outcome: result.run?.outcome ?? "paused" };
    },
  });
}

/** Starts the routine's check if it is due, and gives the run. */
async function attend(
  k: Kernel,
  parts: CheckParts,
  timezone: string,
  routine: Routine & Checking,
): Promise<string | undefined> {
  const { id, owner, schedule } = routine;
  const now = k.now();
  const cron = readableCron(schedule ?? "");
  // Use the pass minute for an unreadable schedule so a failed pause can start again.
  const due =
    cron === undefined
      ? `pause:${now.toISOString().slice(0, 16)}`
      : lastDue(cron, timezone, { now, since: dueSince(routine) })?.toISOString();
  if (due === undefined) {
    return undefined;
  }
  if ((await k.person(owner)) === undefined) {
    await pauseLeft({ ...parts, at: now }, routine);
    return undefined;
  }
  // The time it was due names the run, so a restart or a second process can't start another.
  const key = `check:${id}:${due}`;
  if (
    (await goingChecks(k.store, id)).length > 0 ||
    (await k.store.read(runId(key))) !== undefined
  ) {
    return undefined;
  }
  const input: RoutineWork = { routine: id, at: now.toISOString() };
  const by = { person: owner, via: "clock" } as const;
  return start(k, by, { task: CHECK_TASK, input, key, origin: originOf(id) });
}

interface Look {
  readonly kernel: Kernel;
  readonly parts: CheckParts;
  readonly signal?: AbortSignal | undefined;
}

/**
 * Starts every active routine's check that is due, and gives the runs. Nothing starts in the quiet
 * period. A time that passes while nothing can run, as in it or while the server is down, runs once
 * after.
 */
export async function startDueChecks({ kernel, parts, signal }: Look): Promise<string[]> {
  const { timezone, quiet } = await parts.settings();
  if (inQuiet(quiet, timezone, kernel.now())) {
    return [];
  }
  const active = (await parts.store.list())
    .filter(({ state }) => state === "active")
    .filter(isChecking);
  const { report } = parts;
  return startEach(active, async (routine) => attend(kernel, parts, timezone, routine), {
    ...{ report, signal },
  });
}

/** A check that a person asked for, and the run the kernel keeps of it. */
export interface CheckedNow extends CheckResult {
  readonly id?: string;
}

/** Runs one routine's check outside its schedule. The process that opens the passes has it. */
export interface CheckRunner {
  /** Runs the check now as the routine's owner. Resolves with "running" when one is going. */
  readonly checkNow: (routine: Checking, by: Caller) => Promise<CheckedNow | "running">;
}

/**
 * Runs one check now because a person asked, as the routine's owner, whatever its schedule, its
 * quiet period, or its state: it keeps the run and tells when the check is true. A routine that is
 * off stays off. Resolves with "running" while a run of it is going.
 */
export async function runCheckNow(
  k: Kernel,
  parts: CheckParts,
  routine: Checking,
  by: Caller,
): Promise<CheckedNow | "running"> {
  const { id, owner } = routine;
  const at = k.now();
  if ((await k.person(owner)) === undefined) {
    return pauseLeft({ ...parts, at }, routine);
  }
  if ((await goingChecks(k.store, id)).length > 0) {
    return "running";
  }
  const input: RoutineWork = { routine: id, at: at.toISOString(), manual: true };
  const want = { task: CHECK_TASK, input, origin: originOf(id) } as const;
  // A developer's is Dipper's own work, as the schedule's is, and its log says who asked for it.
  const run = await (by.person === owner
    ? start(k, by, want)
    : start(
        k,
        { person: owner, via: "clock" },
        { ...want, allowed: `${by.person} asked for it.` },
      ));
  const ran = await advance(k, run);
  if (ran === undefined || !isOver(ran)) {
    return "running";
  }
  if (!Value.Check(CheckResult, ran.result)) {
    throw new Error("The check's run ended without saying how it went.");
  }
  return { ...ran.result, id: run };
}
