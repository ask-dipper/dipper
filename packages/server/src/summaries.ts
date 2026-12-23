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

/** The same minute timer and stop-and-drain behavior as alerts. None are written while chat is off. */
export function startSummaries(
  config: Config,
  stores: Stores,
  writerNow: () => SummaryWriter | undefined,
): () => Promise<void> {
  const failed = "summary_scheduler_failed";
  return startMinuteSchedule(
    async (now) => {
      const summaryWriter = writerNow();
      if (summaryWriter === undefined) {
        return 0;
      }
      const { weekStart } = await readClientConfig(config.repoDir);
      return runDueSummaries({
        repoDir: config.repoDir,
        weekStart,
        contextOf: async (owner) => {
          const context = await ownerContext(config, owner, stores);
          return context && { ...context, now, summaryWriter };
        },
        report: (error) => {
          reportError(failed, error);
        },
      });
    },
    { alive: "summary_scheduler_ran", failed },
    config,
  );
}
