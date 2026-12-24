import type { Agent } from "@dipper/agent";
import {
  ownerContext,
  readClientConfig,
  runDueSummaries,
  type Config,
  type Stores,
} from "@dipper/core";
import { startMinuteSchedule } from "./schedule.ts";
import { reportError } from "./telemetry/log.ts";

/** The same minute timer and stop-and-drain behavior as alerts. */
export function startSummaries(
  config: Config,
  stores: Stores,
  agent: Pick<Agent, "refresh" | "summaryWriter">,
): () => Promise<void> {
  const failed = "summary_scheduler_failed";
  return startMinuteSchedule(
    async () => {
      await agent.refresh();
      // No model chosen, its key missing, or chat off: nothing is due until an admin changes that.
      if (agent.summaryWriter === undefined) {
        return 0;
      }
      const { weekStart } = await readClientConfig(config.repoDir);
      return runDueSummaries({
        repoDir: config.repoDir,
        weekStart,
        contextOf: async (owner) => {
          // An admin may turn chat off while a long pass runs.
          await agent.refresh();
          const { summaryWriter } = agent;
          const context =
            summaryWriter === undefined ? undefined : await ownerContext(config, owner, stores);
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
