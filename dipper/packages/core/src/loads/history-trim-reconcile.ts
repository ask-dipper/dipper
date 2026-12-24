// Each completed trim needs one reporting build. It starts as the developer who applied the trim, so
// when they have left, or are no longer a developer, the pass says once that another must start it.
import { CommandError } from "../errors.ts";
import type { FinishedTrimApply, HistoryTrims } from "./drop-runner.ts";
import { reportedApply } from "./history-trim-report.ts";
import type { Runs } from "./run-reader.ts";

export interface TrimBuilds {
  readonly applies: HistoryTrims["finishedTrimApplies"];
  readonly read: Runs["get"];
  readonly buildFor: HistoryTrims["trimBuild"];
  readonly reportError: (error: unknown) => void;
}

export type TrimBuildPass = (signal?: AbortSignal) => Promise<number>;

type Rebuild = (apply: FinishedTrimApply, signal?: AbortSignal) => Promise<void>;

async function reconcileApply(
  deps: TrimBuilds,
  rebuild: Rebuild,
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
  await rebuild(apply, signal);
  return "started";
}

/**
 * Keep handled receipts between passes. Missing runs and errors can be retried. A refusal stands
 * until someone's access changes, so it is retried too but reported once.
 */
export function trimBuildPass(deps: TrimBuilds, rebuild: Rebuild): TrimBuildPass {
  const handled = new Set<string>();
  const refused = new Set<string>();
  function report({ id }: FinishedTrimApply, error: unknown): void {
    if (error instanceof CommandError && error.code === "forbidden") {
      if (refused.has(id)) {
        return;
      }
      refused.add(id);
    }
    deps.reportError(error);
  }
  return async (signal?: AbortSignal): Promise<number> => {
    let reconciled = 0;
    for await (const apply of deps.applies(signal)) {
      signal?.throwIfAborted();
      if (handled.has(apply.id)) {
        continue;
      }
      try {
        const status = await reconcileApply(deps, rebuild, apply, signal);
        if (status !== "pending") {
          handled.add(apply.id);
        }
        if (status === "started") {
          reconciled++;
        }
      } catch (error) {
        signal?.throwIfAborted();
        report(apply, error);
      }
    }
    return reconciled;
  };
}
