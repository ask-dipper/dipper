// Runs routines on their schedules (concept/routines.md#schedule-and-guardrails). Like alerts, this
// process makes a pass each minute and logs an alive event every ten minutes after a finished pass.
import {
  ownerContext,
  readClientConfig,
  runDueRoutines,
  type Config,
  type RoutineRunner,
  type Stores,
} from "@dipper/core";
import { startMinuteSchedule, type MinuteScheduleOptions } from "./schedule.ts";
import { reportError } from "./telemetry/log.ts";

const STOP_WAIT_MS = 5_000;
type RoutinePass = (now: () => Date, signal?: AbortSignal) => Promise<number>;

/** Reports a failed pass or routine error by its class. */
function failed(error: unknown): void {
  reportError("routine_scheduler_failed", error);
}

/** A pass over the stack's routines, each scheduled run executed as its owner. None run while chat is off. */
export function routinePass(
  config: Config,
  stores: Stores,
  runnerNow: () => RoutineRunner | undefined,
): RoutinePass {
  const inFlight = new Map<string, Promise<void>>();
  return async (now, signal) => {
    const runner = runnerNow();
    if (runner === undefined) {
      return 0;
    }
    return runDueRoutines(
      {
        store: stores.routines,
        runner,
        settings: async () => {
          const { timezone } = await readClientConfig(config.repoDir);
          return { timezone };
        },
        contextOf: async (owner) => ownerContext(config, owner, stores),
        now,
        report: failed,
        signal,
      },
      inFlight,
    );
  };
}

/**
 * Makes a pass when the server starts and each minute after. Every ten minutes a finished pass logs
 * `routine_scheduler_ran` so a stopped scheduler shows as a missing heartbeat
 * (concept/measurement.md#uptime-and-missed-schedules).
 */
export function startRoutines(
  pass: RoutinePass,
  options: MinuteScheduleOptions = {},
): () => Promise<void> {
  const shutdown = new AbortController();
  const stop = startMinuteSchedule(
    async (now) => pass(now, shutdown.signal),
    { alive: "routine_scheduler_ran", failed: "routine_scheduler_failed" },
    options,
  );
  return async () => {
    shutdown.abort();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const limit = new Promise<undefined>((resolve) => {
        timer = setTimeout(() => {
          resolve(undefined);
        }, STOP_WAIT_MS);
      });
      await Promise.race([stop(), limit]);
    } finally {
      clearTimeout(timer);
    }
  };
}
