// Each completed trim needs one reporting build, even when the developer has left.
import type { Drops, FinishedTrimApply } from "./drop-runner.ts";
import { reportedApply } from "./history-trim-report.ts";
import type { Runs } from "./run-reader.ts";

export interface TrimBuilds {
  readonly applies: NonNullable<Drops["finishedTrimApplies"]>;
  readonly read: Runs["get"];
  readonly buildFor: NonNullable<Drops["trimBuild"]>;
  readonly reportError: (error: unknown) => void;
}

export type TrimBuildPass = (signal?: AbortSignal) => Promise<number>;

type Rebuild = (apply: FinishedTrimApply, signal?: AbortSignal) => Promise<"started" | "pending">;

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
  return rebuild(apply, signal);
}

/** Keep handled receipts between passes. Missing runs, unavailable owners and errors can be retried. */
export function trimBuildPass(deps: TrimBuilds, rebuild: Rebuild): TrimBuildPass {
  const handled = new Set<string>();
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
        deps.reportError(error);
      }
    }
    return reconciled;
  };
}
