// Reconciles completed trim applies with reporting builds, even when the caller has left.
import { Value } from "typebox/value";
import type { Context } from "../command.ts";
import type { Config } from "../config.ts";
import { dagsterDrops, dagsterRuns } from "../dagster/client.ts";
import { CommandError } from "../errors.ts";
import {
  TRIM_JOB,
  TRIM_REPORT_STEP,
  trimApplyKey,
  type Drops,
  type FinishedTrimApply,
} from "../loads/drop-runner.ts";
import { report } from "../loads/history-trim-configuration.ts";
import { TrimReady } from "../loads/history-trim-report.ts";
import type { OneRun, Runs } from "../loads/run-reader.ts";
import { runCommand } from "../registry.ts";
import type { CommandStores } from "../store-types.ts";
import { ownerContext } from "./owner.ts";

interface Dependencies {
  readonly applies: NonNullable<Drops["finishedTrimApplies"]>;
  readonly read: Runs["get"];
  readonly buildFor: NonNullable<Drops["trimBuild"]>;
  readonly contextOf: (email: string) => Promise<Context | undefined>;
  readonly reportError: (error: unknown) => void;
}

type Pass = (signal?: AbortSignal) => Promise<number>;

function reportedApply(run: OneRun, apply: FinishedTrimApply): boolean {
  const fields = report(run, TRIM_REPORT_STEP);
  return (
    run.job === TRIM_JOB &&
    run.status === "succeeded" &&
    Value.Check(TrimReady, fields) &&
    fields.mode === "apply" &&
    fields.receipt_run === apply.id &&
    trimApplyKey(fields.source, fields.cutoff) === apply.applyKey
  );
}

async function reconcileApply(
  deps: Dependencies,
  apply: FinishedTrimApply,
  signal: AbortSignal | undefined,
): Promise<"started" | "handled" | "pending"> {
  // Any existing build, including a failed one, leaves retries up to a developer.
  if ((await deps.buildFor(apply.id, signal)) !== undefined) {
    return "handled";
  }
  const run = await deps.read(apply.id, signal);
  if (run === undefined) {
    return "pending";
  }
  if (!reportedApply(run, apply)) {
    return "handled";
  }
  const context = await deps.contextOf(apply.startedBy);
  if (context === undefined) {
    return "pending";
  }
  signal?.throwIfAborted();
  // The command enforces the actor's current role and deduplicates under the repo lock.
  const result = await runCommand("load.history.trim.rebuild", { run: apply.id }, context);
  if (!result.ok) {
    throw new CommandError(result.error.code, result.error.message);
  }
  return "started";
}

export function reconcileTrimBuilds(deps: Dependencies): Pass {
  const handled = new Set<string>();
  return async (signal?: AbortSignal): Promise<number> => {
    let reconciled = 0;
    for await (const apply of deps.applies(signal)) {
      signal?.throwIfAborted();
      if (handled.has(apply.id)) {
        continue;
      }
      try {
        const status = await reconcileApply(deps, apply, signal);
        if (status !== "pending") {
          handled.add(apply.id);
        }
        if (status === "started") {
          reconciled++;
        }
      } catch (error) {
        signal?.throwIfAborted();
        deps.reportError(error);
      }
    }
    return reconciled;
  };
}

export function historyTrimBuildPass(
  config: Config,
  stores: CommandStores,
  reportError: Dependencies["reportError"],
): Pass | undefined {
  if (config.dagsterUrl === undefined) {
    return undefined;
  }
  const drops = dagsterDrops(config.dagsterUrl);
  if (drops.finishedTrimApplies === undefined || drops.trimBuild === undefined) {
    return undefined;
  }
  return reconcileTrimBuilds({
    applies: drops.finishedTrimApplies,
    read: dagsterRuns(config.dagsterUrl).get,
    buildFor: drops.trimBuild,
    contextOf: async (email) => ownerContext(config, email, stores),
    reportError,
  });
}
