// Connect automatic reporting builds to Dagster and the original developer's current access.
import type { Context } from "./command.ts";
import type { Config } from "./config.ts";
import { dagsterDrops, dagsterRuns } from "./dagster/client.ts";
import { CommandError } from "./errors.ts";
import {
  trimBuildPass,
  type TrimBuilds,
  type TrimBuildPass,
} from "./loads/history-trim-reconcile.ts";
import { runCommand } from "./registry.ts";
import { ownerContext } from "./schedule/owner.ts";
import type { CommandStores } from "./store-types.ts";

interface Dependencies extends TrimBuilds {
  readonly contextOf: (email: string) => Promise<Context | undefined>;
}

export function reconcileTrimBuilds({ contextOf, ...builds }: Dependencies): TrimBuildPass {
  return trimBuildPass(builds, async (apply, signal) => {
    const context = await contextOf(apply.startedBy);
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
  });
}

export function historyTrimBuildPass(
  config: Config,
  stores: CommandStores,
  reportError: TrimBuilds["reportError"],
): TrimBuildPass | undefined {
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
