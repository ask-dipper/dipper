// Which Dagster jobs Dipper lists as loads, and where the Data health page's Loads card puts
// each one (concept/data-stack.md#loading). An allowlist, not a list of jobs to hide: the dbt
// build, and jobs that load a source. A source's load has an origin in Pipelines' contract, names
// the dataset its rows land in, keeps tables by day, or ships with its schedules. Any other job Dagster marks startable, such as an estimate, a check,
// or a lake move Pipelines adds later, is never listed, so a new maintenance job can't appear
// as a load before Dipper names it. Browser code imports this, so it reaches no Node module.

import { DBT_BUILD_JOB, NON_LOAD_JOB_NAMES } from "./pipelines-jobs.ts";

/** Where the Loads card shows a load: the Build models strip, or the sources table. */
export type LoadPlace = "build" | "source";

/** What decides a load's place. */
interface Placed {
  readonly name: string;
  readonly origin?: "library" | "pipe" | undefined;
  readonly dataset?: string | undefined;
  readonly byDay?: boolean | undefined;
  readonly schedules: readonly unknown[];
}

/** Where a load is shown, or undefined for a job that is never listed as a load. */
export function placeOfLoad(load: Placed): LoadPlace | undefined {
  if (load.name === DBT_BUILD_JOB) {
    return "build";
  }
  if (NON_LOAD_JOB_NAMES.has(load.name)) {
    return undefined;
  }
  const loadsASource =
    load.origin !== undefined ||
    load.dataset !== undefined ||
    load.byDay === true ||
    load.schedules.length > 0;
  return loadsASource ? "source" : undefined;
}

/** The loads Dipper lists, in their order, without any job that isn't one. */
export function listableLoads<T extends Placed>(loads: readonly T[]): T[] {
  return loads.filter((load) => placeOfLoad(load) !== undefined);
}
