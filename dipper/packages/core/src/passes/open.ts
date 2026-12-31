// Dipper's scheduled passes (concept/hosting.md#work-that-starts-by-itself), behind ports for
// email, the in-app agent, and the Home mirror. The web server's timers and the schedule commands
// make the same passes here. Each pass runs under a lease, so a person can ask for one while a
// timer is going, and keeps when it ran, which schedule.status reads.
import { randomUUID } from "node:crypto";
import { activityOrigin } from "../usage/activity.ts";
import { runCheckNow } from "../routines/checks/task.ts";
import type { Checking } from "../routines/schema.ts";
import type { CheckedNow, CheckRunner } from "../routines/runner.ts";
import { chatOffReason } from "../ai/settings-file.ts";
import { clockOf, type Config } from "../config.ts";
import { readClientConfig } from "../client-config/file.ts";
import { CommandError } from "../errors.ts";
import { leases, type Alone } from "../schedule/lease.ts";
import type { PassEnd, PassRecord } from "../schedule/pass-store.ts";
import {
  PASS_NAMES,
  type PassName,
  type PassResult,
  type PassStatus,
  type Schedule,
  type ScheduleStatus,
} from "../schedule/passes.ts";
import { lookAgain } from "../routines/look-again.ts";
import { startWorker, type Worker } from "../kernel/worker.ts";
import type { Caller } from "../kernel/types.ts";
import { checkParts, mailFor } from "./checks.ts";
import { kernelOf } from "./kernel.ts";
import type { ScheduleServices, ScheduleStores, Setting } from "./setting.ts";
import { passesOf, type Pass } from "./work.ts";

const MINUTE_MS = 60_000;
/** How many turns a pass misses before its status says it is late. */
const LATE_TURNS = 3;
/** Who the usage log says made a pass that nobody asked for. */
const DIPPER = "dipper";

interface Turn {
  readonly now: () => Date;
  readonly signal?: AbortSignal | undefined;
}

/** The passes as the process that opened them uses them. */
export interface OpenSchedule extends Schedule, CheckRunner {
  /** Whether this process has what the pass needs. It may still be off, as while chat is. */
  readonly canMake: (pass: PassName) => boolean;
  /**
   * Makes one pass for a timer. A pass that did something is recorded as a usage event of
   * Dipper's own. Rejects with the pass's failure, having kept that it failed.
   */
  readonly onTimer: (pass: PassName, turn: Turn) => Promise<PassResult | "running">;
  /** Does work that waits as it falls due, until it is stopped (concept/work.md). */
  readonly startWork: () => Worker;
}

/** The kind of an error, which holds none of its words: they may quote a person's data. */
function kindOf(error: unknown): string {
  if (error instanceof CommandError) {
    return error.code;
  }
  return error instanceof Error ? error.constructor.name : typeof error;
}

const leaseOf = (pass: PassName): string => `pass:${pass}`;

/** When the pass is next made or has work, where it has run before and this process can make it. */
async function nextOf(pass: Pass, last: PassRecord, now: Date): Promise<string | null> {
  const made = new Date(new Date(last.startedAt).getTime() + pass.everyMinutes * MINUTE_MS);
  const next = pass.next === undefined ? made : await pass.next(now, last);
  return (next === "next turn" ? made : next)?.toISOString() ?? null;
}

const isLate = (pass: Pass, last: PassRecord, now: Date): boolean =>
  now.getTime() - new Date(last.startedAt).getTime() > LATE_TURNS * pass.everyMinutes * MINUTE_MS;

const errorOf = (last: PassRecord | undefined): PassStatus["lastError"] =>
  last === undefined || last.error === null || last.errorAt === null
    ? null
    : { at: last.errorAt, error: last.error };

function timesOf(last: PassRecord | undefined) {
  return {
    lastStartedAt: last?.startedAt ?? null,
    lastEndedAt: last?.endedAt ?? null,
    lastActedAt: last?.actedAt ?? null,
    lastError: errorOf(last),
  };
}

/** The passes over one process's stores and services, and where what they did is kept. */
interface Opened extends Setting {
  readonly passes: Readonly<Record<PassName, Pass>>;
  readonly alone: Alone;
  readonly now: () => Date;
}

/** Does the pass's work and keeps how it went. A turn the process stopped is no failure. */
async function recorded(
  { passes, stores, services }: Opened,
  name: PassName,
  { now, signal }: Turn,
): Promise<PassResult> {
  const kept = stores.passes;
  const last = (await kept.list()).find(({ pass }) => pass === name);
  const startedAt = now().toISOString();
  const errors: string[] = [];
  const report = (error: unknown): void => {
    errors.push(kindOf(error));
    services.report(name, error);
  };
  const end = async (how: Pick<PassEnd, "ok" | "acted" | "error">): Promise<void> =>
    kept.ended(name, { startedAt, endedAt: now().toISOString(), ...how });
  await kept.started(name, startedAt);
  try {
    const acted = await passes[name].run({ now, signal, report, last });
    await end({ ok: true, acted: acted > 0, error: errors.at(-1) });
    return { pass: name, acted, errors };
  } catch (error) {
    const stopped = signal?.aborted === true;
    await end({ ok: false, acted: false, error: stopped ? undefined : kindOf(error) });
    if (!stopped) {
      throw error;
    }
    return { pass: name, acted: 0, errors };
  }
}

/** Why the pass can't be made here now, if it can't. */
const unavailableOf = async ({ missing, off }: Pass): Promise<string | undefined> =>
  missing ?? (await off?.());

/** Refuses what this process can't do, and says why. */
function refuse(why: string | undefined): void {
  if (why !== undefined) {
    throw new CommandError("not_set_up", why);
  }
}

/** Makes the pass, unless another process is making it. */
async function make(opened: Opened, name: PassName, turn: Turn): Promise<PassResult | "running"> {
  const made = await opened.alone(leaseOf(name), async () => recorded(opened, name, turn));
  return made?.value ?? "running";
}

/** Makes the pass for a person, whose answer names only the kind of a failure. */
async function runNow(opened: Opened, name: PassName): Promise<PassResult | "running"> {
  try {
    refuse(await unavailableOf(opened.passes[name]));
    return await make(opened, name, { now: opened.now });
  } catch (error) {
    if (error instanceof CommandError) {
      throw error;
    }
    opened.services.report(name, error);
    throw new CommandError("upstream", `The ${name} pass failed (${kindOf(error)}).`);
  }
}

/**
 * Makes the pass for a timer, and records it as Dipper's own call when it did something. One that
 * is off for now, such as routines while an admin has chat off, does nothing.
 */
async function onTimer(
  opened: Opened,
  name: PassName,
  turn: Turn,
): Promise<PassResult | "running"> {
  const { missing, off } = opened.passes[name];
  refuse(missing);
  if ((await off?.()) !== undefined) {
    return { pass: name, acted: 0, errors: [] };
  }
  const started = turn.now();
  const made = await make(opened, name, turn);
  if (made !== "running" && made.acted > 0) {
    opened.stores.usage.record({
      at: started.toISOString(),
      command: "schedule.run",
      person: DIPPER,
      activity: {
        ...activityOrigin({ trigger: "schedule", executor: "scheduler", initiator: null }),
        attemptId: randomUUID(),
      },
      surface: "schedule",
      app: null,
      ms: Math.max(0, turn.now().getTime() - started.getTime()),
      ok: made.errors.length === 0,
    });
  }
  return made;
}

async function passStatus(
  { passes, now: clock }: Opened,
  name: PassName,
  last: PassRecord | undefined,
  running: boolean,
): Promise<PassStatus> {
  const pass = passes[name];
  const now = clock();
  const off = await pass.off?.();
  return {
    pass: name,
    about: pass.about,
    everyMinutes: pass.everyMinutes,
    running,
    ...timesOf(last),
    next: last === undefined || off !== undefined ? null : await nextOf(pass, last, now),
    // One that is off is never late, and one that never ran only where this process could make it.
    late:
      !running &&
      off === undefined &&
      (last === undefined ? pass.missing === undefined : isLate(pass, last, now)),
    unavailable: pass.missing ?? off ?? null,
  };
}

async function statusOf(opened: Opened): Promise<ScheduleStatus> {
  const { config, stores, services } = opened;
  const [records, held, client] = await Promise.all([
    stores.passes.list(),
    stores.passes.held(),
    readClientConfig(config.repoDir),
  ]);
  const passes = PASS_NAMES.map(async (name) => {
    const last = records.find(({ pass }) => pass === name);
    return passStatus(opened, name, last, held.includes(leaseOf(name)));
  });
  return {
    passes: await Promise.all(passes),
    email: mailFor(opened) !== undefined,
    aiModel:
      services.agent === undefined
        ? chatOffReason(client.models, undefined) === undefined
        : (await services.agent()).routineRunner !== undefined,
  };
}

async function checkNow(
  opened: Opened,
  routine: Checking,
  by: Caller,
): Promise<CheckedNow | "running"> {
  const report = (error: unknown): void => {
    opened.services.report("checks", error);
  };
  return runCheckNow(kernelOf(opened, opened.now, report), checkParts(opened, report), routine, by);
}

/** Opens the passes over a client's stores. Nothing runs until a timer or a person asks. */
export function openSchedule(
  config: Config,
  stores: ScheduleStores,
  services: ScheduleServices,
): OpenSchedule {
  const now = clockOf(config);
  const alone = leases(stores.passes, (error) => {
    services.report("checks", error);
  });
  const setting = { config, stores, services };
  const opened: Opened = { ...setting, alone, passes: passesOf(setting), now };
  return {
    status: async () => statusOf(opened),
    run: async (name) => runNow(opened, name),
    checkNow: async (routine, by) => checkNow(opened, routine, by),
    canMake: (name) => opened.passes[name].missing === undefined,
    onTimer: async (name, turn) => onTimer(opened, name, turn),
    startWork: () => {
      const report = (error: unknown): void => {
        services.report("work", error);
      };
      if (services.agent !== undefined) {
        lookAgain(stores.routines, stores.work, now()).catch(report);
      }
      return startWorker(kernelOf(opened, now), { report });
    },
  };
}
