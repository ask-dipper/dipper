// A dedicated launcher with no caller-supplied settings. Only Dipper Connectors owns the
// storage details and the host's later cutover.
import { CommandError } from "../errors.ts";
import type { LoadRun } from "../loads/run.ts";
import type { Ask } from "./ask.ts";
import { findJob, launch } from "./job-operations.ts";

export type LakeJob = "lake_move" | "lake_rollback";

export interface LakeOperation {
  readonly location: string;
  readonly repository: string;
  readonly start: (tags: Readonly<Record<string, string>>) => Promise<LoadRun>;
}

export type LakeMoves = (name: LakeJob, signal?: AbortSignal) => Promise<LakeOperation>;

export function lakeMovesThrough(ask: Ask): LakeMoves {
  return async (name, signal) => {
    const job = await findJob(ask, name, signal);
    const confirm = job?.load.settings.find((field) => field.name === "confirm");
    if (
      job?.selector.jobName !== name ||
      confirm?.type !== "boolean" ||
      !confirm.required ||
      job.ops.get("confirm")?.length !== 1
    ) {
      throw new CommandError(
        "not_set_up",
        `Dagster needs the startable ${name} job with its confirmation setting. Check Dipper Connectors' lake move configuration.`,
      );
    }
    return {
      location: job.selector.repositoryLocationName,
      repository: job.selector.repositoryName,
      start: async (tags) => launch(ask, job, { settings: { confirm: true }, tags }, signal),
    };
  };
}
