// The port that starts the lookup jobs of a connection's tables and reads their runs
// (concept/connectors.md#the-tables-of-a-connection). Types only: Dagster answers it
// (dagster/client.ts), and sources/look-up.ts asks it.
import type { LoadRun } from "./runner.ts";

/** A lookup's run, with what it reported once it has succeeded, or why it failed. */
export interface Looked {
  readonly run: LoadRun;
  readonly found?: unknown;
  /** Why the lookup failed, as Dipper Connectors said it. */
  readonly reason?: string;
}

/** Starts lookup runs and reads one by its id. */
export interface Lookups {
  /** Starts the job with its settings. Throws not_set_up where Dagster has no such job. */
  readonly start: (
    job: string,
    settings: Readonly<Record<string, string>>,
    tags: Readonly<Record<string, string>>,
    signal?: AbortSignal,
  ) => Promise<LoadRun>;
  /** The run as it stands with its metadata entry, or undefined when Dagster has no such run. */
  readonly read: (run: string, entry: string, signal?: AbortSignal) => Promise<Looked | undefined>;
}
