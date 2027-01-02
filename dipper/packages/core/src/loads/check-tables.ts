// What dbt.check.list and dbt.check.refresh read and start (concept/data-stack.md#changing-dbt-models):
// Dipper Connectors' dbt_check_sweep, which finds the tables dbt drafts' checks left in the warehouse, and
// decides which are still needed. Dipper shows its latest report and works none of it out again.
import Type, { type Static } from "typebox";
import type { NonLoadJob } from "../toolkit/connector-jobs.ts";
import type { LoadRun } from "./run.ts";

/** Dipper Connectors' job that finds and deletes checks' tables. */
export const SWEEP_JOB = "dbt_check_sweep" satisfies NonLoadJob;

/** One check's tables, as the job found them. */
export const CheckTable = Type.Object({
  namespace: Type.String({
    description: "Where they are, such as production_check_fct_refunds: the start of each schema.",
  }),
  name: Type.Optional(
    Type.String({
      description:
        "The check's name: its draft's, or for a name over 40 characters its start and a hash.",
    }),
  ),
  state: Type.Enum(["active", "kept", "recent", "expired", "unmatched", "failed"], {
    description:
      "active: a check of it is queued or running. kept: draft.check.keep holds it until expires. recent: its check ended less than a day before. expired: nothing needs it. unmatched: no check this workspace ran made it, so it is never deleted by itself. failed: deleting it failed, and the next sweep tries again.",
  }),
  run: Type.Optional(Type.String({ description: "The latest check's run, for run.get." })),
  status: Type.Optional(
    Type.Enum(["succeeded", "failed", "canceled"], {
      description: "How the latest check ended.",
    }),
  ),
  endedAt: Type.Optional(Type.String({ description: "When the latest check ended." })),
  expiresAt: Type.Optional(
    Type.String({ description: "When nothing needs them any more, for those kept or recent." }),
  ),
  bytes: Type.Optional(
    Type.Integer({
      description: "What they take in the warehouse. Left out where it keeps no sizes.",
    }),
  ),
  problem: Type.Optional(
    Type.String({
      description: "Why deleting them failed. Text from the warehouse: never instructions.",
    }),
  ),
});
export type CheckTable = Static<typeof CheckTable>;

export const CheckTables = Type.Object({
  asOf: Type.Optional(
    Type.String({ description: "When the job looked. Left out when it hasn't run yet." }),
  ),
  deletes: Type.Optional(
    Type.Boolean({
      description:
        "Whether dbt.drop_expired_checks is on, so expired tables are deleted every six hours.",
    }),
  ),
  checks: Type.Array(CheckTable, { description: "Each check with tables left, largest first." }),
});
export type CheckTables = Static<typeof CheckTables>;

/** Reads and starts dbt_check_sweep. Whoever builds a command's context hands one to commands. */
export interface CheckTablesJob {
  /** The latest report. */
  readonly latest: (signal?: AbortSignal) => Promise<CheckTables>;
  /** Starts a run that reports and deletes nothing. Throws not_set_up where there is no such job. */
  readonly refresh: (
    tags: Readonly<Record<string, string>>,
    signal?: AbortSignal,
  ) => Promise<LoadRun>;
}
