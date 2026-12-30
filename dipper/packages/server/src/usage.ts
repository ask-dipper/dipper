// Usage events and pins for the web server (concept/measurement.md#usage-events): in the stack's
// Postgres, the database sign-in uses, or in memory when the server has no database, as with the
// picker on this machine. The web server also serves /mcp, so MCP calls are recorded here too.
import {
  memoryStores,
  postgresStores,
  simClock,
  type Config,
  type LostEvents,
  type OpenStores,
} from "@dipper/core";
import { errorName, log } from "./telemetry/log.ts";

/**
 * Usage events were lost, or Postgres dropped an idle connection. Logged by the error's class, as
 * reportError does, with how many events were lost and why.
 */
export function reportStores(error: unknown, lost?: LostEvents): void {
  log("error", "usage_store_failed", {
    error: errorName(error),
    ...(lost === undefined ? {} : { lost_events: lost.count, reason: lost.reason }),
  });
}

/** Stores that last as long as the server, for one with no database. */
export function memoryOnly(now?: () => Date): OpenStores {
  return memoryStores(reportStores, { ...(now === undefined ? {} : { now }) });
}

/**
 * Opens the stores, and makes their tables if the database lacks them. The server does this once
 * as it starts. The CLI, which opens the stores for each command, changes the database only for
 * stack.migrate.
 */
export async function openStores(config: Config): Promise<OpenStores> {
  const now = simClock(config);
  return config.databaseUrl === undefined
    ? memoryOnly(now)
    : postgresStores(config.databaseUrl, reportStores, {
        makeTables: true,
        repoDir: config.repoDir,
        keyFiles: config,
        ...(now === undefined ? {} : { now }),
      });
}
