// What every load command checks first: that Dagster is set up (concept/data-stack.md#loading).
// Who may change a load is each command's own role: developers.
import type { Context } from "../command.ts";
import { hasRole } from "../access/access.ts";
import { revParseAtRoot } from "../repo/git.ts";
import { DBT_BUILD_JOB } from "../toolkit/connector-jobs.ts";
import { CommandError, required } from "../errors.ts";
import type { HistoryTrims } from "./drop-runner.ts";
import type { LoadHistories } from "./history.ts";
import { listableLoads } from "./listable.ts";
import { loadsShown } from "./shown.ts";
import type { Load, LoadList, LoadRunner, LocationFailure } from "./runner.ts";

/** Tags sent to Dagster for a run started by a person. */
export function actor(context: Context): Record<string, string> {
  return { "dipper/started-by": context.person.email, "dipper/surface": context.surface.name };
}

const NO_LOADS = "Loads aren't set up here. Set DIPPER_DAGSTER_URL.";

/** The stack's loads, or not_set_up where there is no Dagster. */
export function loadsOf(context: Context): LoadRunner {
  return required(context.loads, NO_LOADS);
}

/** The loads' history loads, or not_set_up where there is no Dagster. */
export function historiesOf(context: Context): LoadHistories {
  return required(context.histories, NO_LOADS);
}

export const NO_TRIMS = "Connect to a Dipper Connectors stack that supports history trimming.";

/** A command that needs these jobs refuses with the same reason the history view shows. */
export function trimJobsOf({ trims }: Context): HistoryTrims {
  return required(trims, NO_TRIMS);
}

/** Only a project staged explicitly for review, never a draft, an arbitrary ref or HEAD. */
export async function preparedProject(context: Context): Promise<string | undefined> {
  if (context.dbtChecks === undefined || !hasRole(context.person, "developer")) {
    return undefined;
  }
  const [commit] =
    (await revParseAtRoot(context.repoDir, [
      "--verify",
      "refs/heads/dipper/project-check^{commit}",
    ])) ?? [];
  return commit;
}

/** Read healthy loads and any failed locations in the same Dagster snapshot. */
export async function loadListing(context: Context): Promise<LoadList> {
  const failedLocations: LocationFailure[] = [];
  const loads = await listedLoads(context, undefined, (failure) => {
    failedLocations.push(failure);
  });
  const build = loads.find((load) => load.name === DBT_BUILD_JOB);
  const projectCommit = build === undefined ? undefined : await preparedProject(context);
  return {
    loads:
      projectCommit === undefined
        ? loads
        : loads.map((load) => (load === build ? { ...load, projectCommit } : load)),
    ...(failedLocations.length ? { failedLocations } : {}),
  };
}

/** Use the same source origins and inclusion rule for discovery, single jobs and batches. */
async function listedLoads(
  context: Context,
  only?: string,
  failed?: (failure: LocationFailure) => void,
): Promise<Load[]> {
  const runner = loadsOf(context);
  const loads = await runner.list(context.signal, only, failed);
  return listableLoads(await loadsShown(context, loads));
}

/** A runner may return other jobs even when asked for one. */
async function findLoad(context: Context, name: string): Promise<Load | undefined> {
  return (await listedLoads(context, name)).find((load) => load.name === name);
}

export async function namedLoad(context: Context, name: string): Promise<Load> {
  const found = await findLoad(context, name);
  if (found === undefined) {
    throw new CommandError(
      "not_found",
      `There is no load named ${name}. load.list gives the loads' names.`,
    );
  }
  return found;
}

/** The dataset the load writes, as Dagster names it. */
export async function datasetOf(context: Context, load: string): Promise<string> {
  const found = await namedLoad(context, load);
  if (found.dataset === undefined) {
    throw new CommandError(
      "not_set_up",
      `Dagster doesn't say which dataset ${load} writes, so there is nothing to look at. Upgrade Dipper Connectors to a version that names it.`,
    );
  }
  return found.dataset;
}
