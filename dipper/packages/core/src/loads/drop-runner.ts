// Dipper Connectors' jobs that delete by name (docs/dagster-conventions.md, Dipper Connectors' ADR 0061): a
// source's data, one table a connection no longer lists, a draft's scratch build, and a removed
// model's table. Each takes a name, never a
// table, and refuses itself while anything still uses what it would delete. Dipper starts one only
// from the command that owns it (loads/drops.ts), and never lists one as a load.
import type { NonLoadJob } from "../toolkit/connector-jobs.ts";
import type { LoadRun } from "./run.ts";

/** Each drop job by what it deletes, with the one setting it takes. */
export const DROPS = {
  /** A turned-off source's raw and staging tables, its state, coverage, and loaded days. */
  sourceData: { job: "source_drop", setting: "source" },
  /** The scratch dataset a pipe's check loaded its sample into. */
  pipeScratch: { job: "source_check_drop", setting: "name" },
  /** The scratch namespace a dbt draft's check built in. */
  dbtScratch: { job: "dbt_check_drop", setting: "name" },
  /** One table a connection no longer lists, named <source>.<connection>.<table>. */
  sourceTable: { job: "source_table_drop", setting: "table" },
  /** A removed dbt model's table. */
  modelTable: { job: "dbt_model_drop", setting: "model" },
} as const satisfies Readonly<
  Record<string, { readonly job: NonLoadJob; readonly setting: string }>
>;

export type Drop = (typeof DROPS)[keyof typeof DROPS];

/** The job that deletes a table's rows once a person confirms its source emptied it. */
export const EMPTY_JOB = "source_table_empty" satisfies NonLoadJob;
export const EMPTY_REPORT_STEP = "confirm_empty_table";

/** Starts Dipper Connectors' drop jobs. Whoever builds a command's context hands one to commands. */
export interface Drops {
  /** Previews or applies a confirmed emptying. Throws not_set_up where Dagster has no such job. */
  readonly startEmpty: (
    settings: Readonly<Record<string, string>>,
    tags: Readonly<Record<string, string>>,
    signal?: AbortSignal,
  ) => Promise<LoadRun>;
  /** Starts the drop of what the name names. Throws not_set_up where Dagster has no such job. */
  readonly start: (
    drop: Drop,
    name: string,
    tags: Readonly<Record<string, string>>,
    signal?: AbortSignal,
  ) => Promise<LoadRun>;
}
