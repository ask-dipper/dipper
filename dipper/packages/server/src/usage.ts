// Usage events and pins for the web server (concept/measurement.md#usage-events): in the stack's
// Postgres, the database sign-in uses, or in memory when the server has no database, as with the
// picker on this machine. The web server also serves /mcp, so MCP calls are recorded here too.
import { memoryStores, postgresStores, type Config, type OpenStores } from "@dipper/core";
import { reportError } from "./telemetry/log.ts";

/**
 * A usage write nothing waits on failed, or Postgres dropped an idle connection. Logged by its
 * class, and reported (reportError).
 */
export function reportStores(error: unknown): void {
  reportError("usage_store_failed", error);
}

/** Stores that last as long as the server, for one with no database. */
export function memoryOnly(): OpenStores {
  return memoryStores(reportStores);
}

/**
 * Opens the stores, and makes their tables if the database lacks them. The server does this once
 * as it starts. The CLI, which opens the stores for each command, changes the database only for
 * stack.migrate.
 */
export async function openStores(config: Config): Promise<OpenStores> {
  return config.auth === undefined
    ? memoryOnly()
    : postgresStores(config.auth.databaseUrl, reportStores, { makeTables: true });
}
