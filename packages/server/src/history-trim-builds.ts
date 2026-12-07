import { historyTrimBuildPass, type Config, type Stores } from "@dipper/core";
import { startMinuteSchedule } from "./schedule.ts";
import { reportError } from "./telemetry/log.ts";

/** Reconciles durable trim receipts at startup and once a minute. */
export function startHistoryTrimBuilds(
  config: Config,
  stores: Stores,
): (() => Promise<void>) | undefined {
  const failed = "history_trim_build_scheduler_failed";
  const pass = historyTrimBuildPass(config, stores, (error) => {
    reportError(failed, error);
  });
  if (pass === undefined) {
    return undefined;
  }
  const shutdown = new AbortController();
  const stop = startMinuteSchedule(
    async () => {
      try {
        return await pass(shutdown.signal);
      } catch (error) {
        if (!shutdown.signal.aborted) {
          throw error;
        }
        return 0;
      }
    },
    { alive: "history_trim_build_scheduler_ran", failed },
    config,
  );
  return async () => {
    shutdown.abort();
    await stop();
  };
}
