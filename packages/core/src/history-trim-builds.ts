// Connect automatic reporting builds to Dagster and the original developer's current access.
import type { Config } from "./config.ts";
import { dagsterRuns, dagsterTrims } from "./dagster/client.ts";
import { CommandError } from "./errors.ts";
import {
  trimBuildPass,
  type TrimBuilds,
  type TrimBuildPass,
} from "./loads/history-trim-reconcile.ts";
import { runCommand } from "./registry.ts";
import { ownerContext } from "./schedule/owner.ts";
import type { CommandStores } from "./store-types.ts";

export function historyTrimBuildPass(
  config: Config,
  stores: CommandStores,
  reportError: TrimBuilds["reportError"],
): TrimBuildPass | undefined {
  if (config.dagsterUrl === undefined) {
    return undefined;
  }
  const trims = dagsterTrims(config.dagsterUrl);
  const builds = {
    applies: trims.finishedTrimApplies,
    read: dagsterRuns(config.dagsterUrl).get,
    buildFor: trims.trimBuild,
    reportError,
  };
  return trimBuildPass(builds, async (apply, signal) => {
    const context = await ownerContext(config, apply.startedBy, stores);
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
