// One classification for Dagster reads and launches, command checks and Data health.
// Browser code imports this module too.
import { DBT_BUILD_JOB, NON_LOAD_JOBS } from "./pipelines-jobs.ts";
import type { Load } from "./runner.ts";

export type LoadPlace = "build" | "source";

/** New contracts guarantee roles; older ones identify sources by job name. */
export type PipelineJobs = { readonly drops: ReadonlySet<string> } & (
  | { readonly rolesRequired: true }
  | { readonly rolesRequired: false; readonly isSource: (name: string) => boolean }
);

type Placed = Pick<Load, "name" | "origin" | "dataset" | "byDay" | "jobRole"> & {
  readonly schedules: readonly unknown[];
};

/** Only dedicated commands may run these jobs, even if a stack mistags one. */
export function reservedJob(name: string, jobs?: PipelineJobs): boolean {
  return Object.hasOwn(NON_LOAD_JOBS, name) || jobs?.drops.has(name) === true;
}

/** Only for stacks that don't promise a role on every job. */
function legacyPlace(load: Placed, isSource?: (name: string) => boolean): LoadPlace | undefined {
  if (load.name === DBT_BUILD_JOB) {
    return "build";
  }
  const source =
    load.origin !== undefined ||
    load.name.startsWith("pipe_") ||
    load.dataset !== undefined ||
    load.byDay === true ||
    load.schedules.length > 0 ||
    isSource?.(load.name) === true;
  return source ? "source" : undefined;
}

export function placeOfLoad(load: Placed, jobs?: PipelineJobs): LoadPlace | undefined {
  if (reservedJob(load.name, jobs)) {
    return undefined;
  }
  if (load.jobRole === undefined) {
    return jobs?.rolesRequired === true ? undefined : legacyPlace(load, jobs?.isSource);
  }
  if (load.jobRole === "build") {
    return "build";
  }
  return load.jobRole === "load" ? "source" : undefined;
}

/** The loads Dipper lists, in their order, without any job that isn't one. */
export function listableLoads<T extends Placed>(loads: readonly T[], jobs?: PipelineJobs): T[] {
  return loads.filter((load) => placeOfLoad(load, jobs) !== undefined);
}
