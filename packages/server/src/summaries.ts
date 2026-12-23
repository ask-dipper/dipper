import {
  ownerContext,
  readClientConfig,
  runDueSummaries,
  type Config,
  type Stores,
  type SummaryWriter,
} from "@dipper/core";
import { startMinuteSchedule } from "./schedule.ts";
import { reportError } from "./telemetry/log.ts";

/** The same minute timer and stop-and-drain behavior as alerts. */
export function startSummaries(
  config: Config,
  stores: Stores,
  summaryWriter: SummaryWriter,
): () => Promise<void> {
  const failed = "summary_scheduler_failed";
  return startMinuteSchedule(
    async () => {
      const { weekStart } = await readClientConfig(config.repoDir);
      return runDueSummaries({
        repoDir: config.repoDir,
        weekStart,
        contextOf: async (owner) => {
          const context = await ownerContext(config, owner, stores);
          return context && { ...context, now: () => new Date(), summaryWriter };
        },
        report: (error) => {
          reportError(failed, error);
        },
      });
    },
    { alive: "summary_scheduler_ran", failed },
    config.client,
  );
}
