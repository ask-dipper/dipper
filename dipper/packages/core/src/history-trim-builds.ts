// Connect automatic reporting builds to Dagster and the original developer's current access.
import { resultOf } from "./command.ts";
import type { Config } from "./config.ts";
import { CommandError } from "./errors.ts";
import { dagsterRuns, dagsterTrims } from "./dagster/client.ts";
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
    if (context?.person.role !== "developer") {
      throw new CommandError(
        "forbidden",
        `Whoever applied history trim ${apply.id} is no longer a developer here, so Dipper didn't start its reporting build, and reports keep the older rows. A developer can start it: load.history.trim.rebuild with run ${apply.id}.`,
      );
    }
    signal?.throwIfAborted();
    // The developer didn't make this call, so it isn't recorded as their usage. The pass has its own.
    const { usage: _usage, ...unrecorded } = context;
    // The command enforces the actor's current role and deduplicates under the repo lock.
    resultOf(await runCommand("load.history.trim.rebuild", { run: apply.id }, unrecorded));
  });
}
