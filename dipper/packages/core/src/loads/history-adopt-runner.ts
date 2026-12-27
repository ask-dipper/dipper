// Starts and reads Dipper Connectors' job that records days copied from another pipeline as loaded
// (docs/dagster-conventions.md, Dipper Connectors' ADR 0115). toolkit/connector-jobs.ts has its names
// and checks its contract. The job checks the copy first and never changes a row.
import type { AdoptSettings } from "../toolkit/connector-jobs.ts";
import type { LoadRun } from "./run.ts";

/** The tag a preview carries, for the source, days and tables it was asked about. */
export const ADOPT_ASKED = "dipper/adopt-asked";

/** What a successful run reported, uncut, and what it was asked. */
export interface AdoptOutput {
  /** The hash Dipper tagged a preview with. */
  readonly asked?: string;
  /** Unset where the run's settings can't be read. */
  readonly mode?: "preview" | "apply";
  /** Unset where the report lies beyond the events Dipper reads, or an apply's couldn't be read. */
  readonly details?: Readonly<Record<string, string>>;
}

/** Starts the job, and reads its whole report. */
export interface HistoryAdoptions {
  /** Throws not_set_up where Dagster has no such job. */
  readonly startAdopt: (
    settings: AdoptSettings,
    tags: Readonly<Record<string, string>>,
    signal?: AbortSignal,
  ) => Promise<LoadRun>;
  readonly adoptOutput: (run: string, signal?: AbortSignal) => Promise<AdoptOutput>;
}
