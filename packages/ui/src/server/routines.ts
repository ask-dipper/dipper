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
import { startMinuteSchedule, type MinuteScheduleOptions, type Pass } from "./schedule.ts";
import { reportError } from "./telemetry/log.ts";

/** Reports a failed pass or routine error by its class. */
function failed(error: unknown): void {
  reportError("routine_scheduler_failed", error);
}

/** A pass over the stack's routines, each scheduled run executed as its owner. */
export function routinePass(config: Config, stores: Stores, runner: RoutineRunner): Pass {
  return async (now) =>
    runDueRoutines({
      store: stores.routines,
      runner,
      settings: async () => {
        const { timezone } = await readClientConfig(config.repoDir);
        return { timezone };
      },
      contextOf: async (owner) => ownerContext(config, owner, stores),
      now,
      report: failed,
    });
}

/**
 * Makes a pass when the server starts and each minute after. Every ten minutes a finished pass logs
 * `routine_scheduler_ran` so a stopped scheduler shows as a missing heartbeat
 * (concept/measurement.md#uptime-and-missed-schedules).
 */
export function startRoutines(
  pass: Pass,
  options: MinuteScheduleOptions = {},
): () => Promise<void> {
  return startMinuteSchedule(
    pass,
    { alive: "routine_scheduler_ran", failed: "routine_scheduler_failed" },
    options,
  );
}
