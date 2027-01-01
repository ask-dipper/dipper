// The job that runs a routine's check (concept/alerts.md#schedule), and what starts it: the minute's
// look for checks that are due, and a person who asks for one now.
import { Value } from "typebox/value";
import { startEach } from "../../jobs/due.ts";
import { advance, Refused, start, type JobCall, type Jobs, type JobWork } from "../../jobs/run.ts";
import { isOver, jobId, type Caller } from "../../jobs/schema.ts";
import type { JobStore } from "../../jobs/store.ts";
import { dueSince, inQuiet, lastDue, readableCron } from "../../schedule/cron.ts";
import { turnOf } from "../begin.ts";
import { goingChecks, originOf } from "../history.ts";
import {
  CHECK_JOB,
  isChecking,
  type Checking,
  type Routine,
  type RoutineWork,
  type StoredRoutine,
} from "../schema.ts";
import type { CheckedNow } from "../runner.ts";
import { pause, pauseLeft, runRoutineCheck, type CheckParts, type RunParts } from "./run.ts";
import { CheckResult } from "./schema.ts";

/** How long a run waits for an earlier one of the same routine. */
const TURN_MS = 1000;

/** Whether an earlier run of the check still goes. They take turns, so none sends what one sent. */
async function mustWait(work: JobStore, routine: string, { id }: JobCall): Promise<boolean> {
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

export const checkWork = (parts: CheckParts): JobWork => ({
  kind: CHECK_JOB,
  run: async (input, call) => {
    const { routine, work } = await turnOf(parts.store, input, call);
    if (await mustWait(parts.work, routine.id, call)) {
      return { again: new Date(call.now.getTime() + TURN_MS) };
    }
    if (!isChecking(routine)) {
      throw new Refused("The routine was removed.");
    }
    const { at: started, manual: asked = false } = work;
    const at = new Date(started);
    if (!asked && overtaken(routine, at)) {
      return { result: { run: null, stopped: null, message: false }, outcome: "changed" };
    }
    const result = await runOrPause({ ...parts, at, run: call.id, asked }, routine);
    return { result, outcome: result.run?.outcome ?? "paused" };
  },
});

/** Starts the routine's check if it is due, and gives the run. */
async function attend(
  k: Jobs,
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
  if (!(await k.listed(owner))) {
    await pauseLeft({ ...parts, at: now }, routine);
    return undefined;
  }
  // The time it was due names the run, so a restart or a second process can't start another.
  const key = `check:${id}:${due}`;
  if (
    (await goingChecks(k.store, id)).length > 0 ||
    (await k.store.read(jobId(key))) !== undefined
  ) {
    return undefined;
  }
  const input: RoutineWork = { routine: id, at: now.toISOString() };
  const by = { person: owner, via: "clock" } as const;
  return start(k, by, { kind: CHECK_JOB, input, key, origin: originOf(id) });
}

interface Look {
  readonly jobs: Jobs;
  readonly parts: CheckParts;
  readonly signal?: AbortSignal | undefined;
}

/**
 * Starts every active routine's check that is due, and gives the runs. Nothing starts in the quiet
 * period. A time that passes while nothing can run, as in it or while the server is down, runs once
 * after.
 */
export async function startDueChecks({ jobs, parts, signal }: Look): Promise<string[]> {
  const { timezone, quiet } = await parts.settings();
  if (inQuiet(quiet, timezone, jobs.now())) {
    return [];
  }
  const active = (await parts.store.list())
    .filter(({ state }) => state === "active")
    .filter(isChecking);
  const { report } = parts;
  return startEach(active, async (routine) => attend(jobs, parts, timezone, routine), {
    ...{ report, signal },
  });
}

/**
 * Runs one check now because a person asked, as the routine's owner, whatever its schedule, its
 * quiet period, or its state: it keeps the run and tells when the check is true. A routine that is
 * off stays off. Resolves with "running" while a run of it is going.
 */
export async function runCheckNow(
  k: Jobs,
  parts: CheckParts,
  routine: Checking,
  by: Caller,
): Promise<CheckedNow | "running"> {
  const { id, owner } = routine;
  const at = k.now();
  if (!(await k.listed(owner))) {
    return pauseLeft({ ...parts, at }, routine);
  }
  if ((await goingChecks(k.store, id)).length > 0) {
    return "running";
  }
  const input: RoutineWork = { routine: id, at: at.toISOString(), manual: true };
  const want = { kind: CHECK_JOB, input, origin: originOf(id) } as const;
  // A developer's is Dipper's own work, as the schedule's is, and its log says who asked for it.
  const run = await (by.person === owner
    ? start(k, by, want)
    : start(
        k,
        { person: owner, via: "clock" },
        { ...want, because: `${by.person} asked for it.` },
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
