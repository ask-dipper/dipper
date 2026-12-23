// Usage events and pins for the web server (concept/measurement.md#usage-events): in the stack's
// Postgres, the database sign-in uses, or in memory when the server has no database, as with the
// picker on this machine. The web server also serves /mcp, so MCP calls are recorded here too.
// This process runs the nightly rollup, since a stack has one web server and nothing else that
// wakes each night.
import {
  memoryStores,
  postgresStores,
  type Config,
  type LostEvents,
  type OpenStores,
} from "@dipper/core";
import { startEvery, systemClock, type Clock } from "./schedule.ts";
import { errorName, log, reportError } from "./telemetry/log.ts";

/**
 * Usage events were lost, or Postgres dropped an idle connection. Logged by the error's class, as
 * reportError does, with how many events were lost and why.
 */
function report(error: unknown, lost?: LostEvents): void {
  log("error", "usage_store_failed", {
    error: errorName(error),
    ...(lost === undefined ? {} : { lost_events: lost.count, reason: lost.reason }),
  });
}

/** Stores that last as long as the server, for one with no database. */
export function memoryOnly(): OpenStores {
  return memoryStores(report);
}

/**
 * Opens the stores, and makes their tables if the database lacks them. The server does this once
 * as it starts, so the CLI, which opens the stores for each command, never changes the database.
 */
export async function openStores(config: Config): Promise<OpenStores> {
  return config.auth === undefined
    ? memoryOnly()
    : postgresStores(config.auth.databaseUrl, report, { makeTables: true });
}

const HOUR_MS = 60 * 60 * 1000;

/**
 * Runs the rollup once for each UTC day: when the server starts, then within the hour after each
 * midnight UTC. A run that fails is logged and tried again the next hour, and running twice for
 * the same day changes nothing. Returns a function that stops and drains the schedule.
 */
export function startNightly(
  rollUp: (today: string) => Promise<void>,
  clock: Clock = systemClock,
  failed: (error: unknown) => void = rollUpFailed,
): () => Promise<void> {
  let done = "";
  const pass = async (): Promise<void> => {
    const today = clock.now().toISOString().slice(0, 10);
    if (today !== done) {
      await rollUp(today);
      done = today;
    }
  };
  return startEvery(HOUR_MS, pass, { clock, failed });
}

/** Reports a failed rollup by its class. It runs again within the hour. */
function rollUpFailed(error: unknown): void {
  reportError("usage_rollup_failed", error);
}
