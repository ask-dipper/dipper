// The kernel's task that runs an alert's check (concept/alerts.md#schedule), and what starts it: the
// minute's look for alerts that are due, and a person who asks for one now.
import { Value } from "typebox/value";
import { runId, start } from "../kernel/runs.ts";
import { isOver } from "../kernel/schema.ts";
import { advance } from "../kernel/steps.ts";
import type { WorkStore } from "../kernel/store.ts";
import {
  defineTask,
  Refused,
  type Call,
  type Caller,
  type Kernel,
  type Task,
} from "../kernel/types.ts";
import { dueSince, inQuiet, lastDue, readableCron } from "../schedule/cron.ts";
import { startEach } from "../tasks/due.ts";
import { going, originOf } from "./history.ts";
import { pause, pauseLeft, runAlert, type AlertParts, type RunParts } from "./run.ts";
import { ALERT_TASK, AlertResult, AlertWork, type Alert, type AlertRunNow } from "./schema.ts";

/** How long a run waits for an earlier one of the same alert. */
const TURN_MS = 1000;

/** Whether an earlier run of the alert still goes. They take turns, so none sends what one sent. */
async function mustWait(work: WorkStore, alert: string, { id }: Call): Promise<boolean> {
  const all = await going(work, alert);
  const mine = all.find((run) => run.id === id);
  const rank = ({ created, id: key }: { created: string; id: string }) => `${created} ${key}`;
  return mine !== undefined && all.some((run) => rank(run) < rank(mine));
}

/** Its owner turned it off or changed it since it was due, so it waits for its next time. */
const overtaken = ({ state, updatedAt }: Alert, at: Date): boolean =>
  state !== "active" || new Date(updatedAt) > at;

/** A pause notice needs the same work record as a scheduled check. Manual runs ignore the schedule. */
async function runOrPause(parts: RunParts, alert: Alert): Promise<AlertRunNow> {
  if (parts.asked !== true && readableCron(alert.schedule) === undefined) {
    return pause(parts, alert, `Its schedule, ${alert.schedule}, isn't one Dipper can run.`);
  }
  return runAlert(parts, alert);
}

export function alertTask(parts: AlertParts, work: WorkStore): Task {
  const { store } = parts;
  return defineTask({
    name: ALERT_TASK,
    input: AlertWork,
    output: AlertResult,
    // It only reads data and tells its owner.
    changes: () => false,
    barred: async ({ alert }, person) => {
      const found = await store.get(alert);
      return found === undefined || found.owner === person
        ? undefined
        : "An alert runs only as its owner.";
    },
    look: async ({ alert }) => Promise.resolve({ words: "Run an alert", target: alert }),
    run: async ({ alert: id, at: started, asked = false }, call) => {
      if (await mustWait(work, id, call)) {
        return { wait: { until: new Date(call.now.getTime() + TURN_MS) } };
      }
      const alert = await store.get(id);
      if (alert === undefined) {
        throw new Refused("The alert was removed.");
      }
      const at = new Date(started);
      if (!asked && overtaken(alert, at)) {
        return { result: { run: null, stopped: null, message: false }, outcome: "changed" };
      }
      const { run, stopped, message } = await runOrPause({ ...parts, at, asked }, alert);
      return {
        result: { run: run ?? null, stopped: stopped ?? null, message },
        outcome: run?.outcome ?? "paused",
      };
    },
  });
}

/** Starts the alert's run if it is due, and gives it. */
async function attend(
  k: Kernel,
  parts: AlertParts,
  timezone: string,
  alert: Alert,
): Promise<string | undefined> {
  const { id, owner, schedule } = alert;
  const now = k.now();
  const cron = readableCron(schedule);
  // Use the pass minute for an unreadable schedule so a failed pause can start again.
  const due =
    cron === undefined
      ? `pause:${now.toISOString().slice(0, 16)}`
      : lastDue(cron, timezone, { now, since: dueSince(alert) })?.toISOString();
  if (due === undefined) {
    return undefined;
  }
  if ((await k.person(owner)) === undefined) {
    await pauseLeft({ ...parts, at: now }, alert);
    return undefined;
  }
  // The time it was due names the run, so a restart or a second process can't start another.
  const key = `alert:${id}:${due}`;
  if ((await going(k.store, id)).length > 0 || (await k.store.read(runId(key))) !== undefined) {
    return undefined;
  }
  const input: AlertWork = { alert: id, at: now.toISOString() };
  return start(
    k,
    { person: owner, via: "clock" },
    {
      ...{ task: ALERT_TASK, input, key, origin: originOf(id) },
    },
  );
}

interface Look {
  readonly kernel: Kernel;
  readonly parts: AlertParts;
  readonly signal?: AbortSignal | undefined;
}

/**
 * Starts every active alert that is due, and gives the runs. Nothing starts in the quiet period. A
 * time that passes while nothing can run, as in it or while the server is down, runs once after.
 */
export async function startDueAlerts({ kernel, parts, signal }: Look): Promise<string[]> {
  const { timezone, quiet } = await parts.settings();
  if (inQuiet(quiet, timezone, kernel.now())) {
    return [];
  }
  const active = (await parts.store.list()).filter(({ state }) => state === "active");
  const { report } = parts;
  return startEach(active, async (alert) => attend(kernel, parts, timezone, alert), {
    ...{ report, signal },
  });
}

/**
 * Runs one alert's check now because a person asked, as its owner, whatever its schedule, its quiet
 * period, or its state: it keeps the run and sends its message when the check is true. An alert
 * that is off stays off. Resolves with "running" while a run of it is going.
 */
export async function runAlertNow(
  k: Kernel,
  parts: AlertParts,
  alert: Alert,
  by: Caller,
): Promise<AlertRunNow | "running"> {
  const { id, owner } = alert;
  const at = k.now();
  if ((await k.person(owner)) === undefined) {
    return pauseLeft({ ...parts, at }, alert);
  }
  if ((await going(k.store, id)).length > 0) {
    return "running";
  }
  const input: AlertWork = { alert: id, at: at.toISOString(), asked: true };
  const want = { task: ALERT_TASK, input, origin: originOf(id) } as const;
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
  if (!Value.Check(AlertResult, ran.result)) {
    throw new Error("The alert's run ended without saying how it went.");
  }
  const { result } = ran;
  return { ...result, run: result.run ?? undefined, stopped: result.stopped ?? undefined };
}
