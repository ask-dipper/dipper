// Starts a reporting build for a verified deletion receipt. The receipt is the idempotency key.
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { withRepoOperationLock } from "../repo/lock.ts";
import { AFTER_TRIM, TRIM_JOB } from "./drop-runner.ts";
import { loadsOf } from "./guard.ts";
import { checkedRun } from "./history-trim-configuration.ts";
import { actor, jobs, ready, reviewedRevisions } from "./history-trim-report.ts";
import { DBT_BUILD_JOB } from "./pipelines-jobs.ts";
import type { LoadRun } from "./run.ts";

/** Finds the receipt, reuses its build, or starts one from the checked revision. */
export async function rebuildAfterTrim(
  context: Context,
  id: string,
  retry: boolean,
): Promise<LoadRun> {
  const fields = ready(await checkedRun(context, id, TRIM_JOB));
  const receipt = fields.receipt_run;
  if (receipt === undefined) {
    throw new CommandError("conflict", "This preview has no committed deletion to rebuild from.");
  }
  return withRepoOperationLock(
    context.repoDir,
    "history-rebuild",
    async () => {
      const existing = await jobs(context).trimBuild(receipt, context.signal);
      if (existing !== undefined) {
        if (existing.status !== "failed" && existing.status !== "canceled") {
          return existing;
        }
        if (!retry) {
          throw new CommandError(
            "conflict",
            "The reporting build did not finish. Retry just the build.",
          );
        }
      }
      const reviewed = await reviewedRevisions(context, id);
      const run = await loadsOf(context).start(
        {
          load: DBT_BUILD_JOB,
          settings: { ref: reviewed.buildRevision ?? reviewed.revision },
          tags: { ...actor(context), [AFTER_TRIM]: receipt },
        },
        context.signal,
      );
      return run;
    },
    { signal: context.signal },
  );
}
