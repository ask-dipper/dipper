// Runs routines on their schedules (concept/routines.md#schedule-and-guardrails).
import type { Agent } from "@dipper/agent";
import {
  ownerContext,
  readClientConfig,
  runDueRoutines,
  type Config,
  type Stores,
} from "@dipper/core";
import { whileOn } from "./agent-ports.ts";
import { startMinuteSchedule } from "./schedule.ts";
import { reportError } from "./telemetry/log.ts";

const STOP_WAIT_MS = 5_000;

/**
 * Starts the stack's due routines each minute, each one run as its owner. The function it returns
 * aborts the runs in progress and waits for them, but no longer than STOP_WAIT_MS.
 */
export function startRoutines(
  config: Config,
  stores: Stores,
  agent: Pick<Agent, "refresh" | "available" | "routineRunner">,
): () => Promise<void> {
  const failed = "routine_scheduler_failed";
  const inFlight = new Map<string, Promise<void>>();
  const shutdown = new AbortController();
  const stop = startMinuteSchedule(
    whileOn(agent, async () =>
      runDueRoutines(
        {
          store: stores.routines,
          runner: agent.routineRunner,
          settings: async () => {
            const { timezone } = await readClientConfig(config.repoDir);
            return { timezone };
          },
          contextOf: async (owner) => ownerContext(config, owner, stores),
          now: () => new Date(),
          report: (error) => {
            reportError(failed, error);
          },
          signal: shutdown.signal,
        },
        inFlight,
      ),
    ),
    { alive: "routine_scheduler_ran", failed },
    config.client,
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
