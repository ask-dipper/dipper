// The load adapter applies Dipper's job filtering and schedule rules to the shared Dagster
// job operations. History reads use the same job lookup as load starts.
import Type from "typebox";
import { CommandError } from "../errors.ts";
import { listableLoads, placeOfLoad, reservedJob } from "../loads/listable.ts";
import type { PipelineJobs } from "../toolkit/connector-jobs.ts";
import type {
  Load,
  LoadRunner,
  LocationFailure,
  LoadStart,
  Reloaded as ReloadOutcome,
  ReloadUntil,
  ScheduleSwitch,
} from "../loads/runner.ts";
import type { Ask } from "./ask.ts";
import { scheduleIdOf } from "./as-schedule.ts";
import {
  findJob,
  launch,
  launchAs,
  listJobs,
  listLocations,
  noLoad,
  type Lister,
} from "./job-operations.ts";
import type { Startable } from "./jobs.ts";
import { LocationResult } from "./reply.ts";
import { reasonOf } from "./run-logs.ts";
import { RELOAD, SWITCH_OFF, SWITCH_ON } from "./queries.ts";

const Switched = Type.Object({
  switched: Type.Object({ __typename: Type.String(), message: Type.Optional(Type.String()) }),
});

const Reloaded = Type.Object({
  reloaded: Type.Object({
    __typename: Type.String(),
    message: Type.Optional(Type.String()),
    locationOrLoadError: LocationResult,
  }),
});

export type ReadJobs = () => Promise<PipelineJobs>;

async function findLoadJob(
  ask: Ask,
  load: string,
  jobs: PipelineJobs | undefined,
  signal: AbortSignal | undefined,
): Promise<Startable | undefined> {
  if (reservedJob(load, jobs)) {
    return undefined;
  }
  const job = await findJob(ask, load, signal);
  return job !== undefined && placeOfLoad(job.load, jobs) !== undefined ? job : undefined;
}

/** The load by its name, as Dagster has it now. */
export async function startableLoad(
  ask: Ask,
  load: string,
  jobs: PipelineJobs | undefined,
  signal: AbortSignal | undefined,
): Promise<Startable> {
  const job = await findLoadJob(ask, load, jobs, signal);
  if (job === undefined) {
    throw noLoad(load);
  }
  return job;
}

/** Returns the current load, switching the named schedule and refreshing the load if needed. */
async function switchSchedule(
  ask: Ask,
  { load, schedule, on }: ScheduleSwitch,
  jobs: PipelineJobs | undefined,
  signal: AbortSignal | undefined,
): Promise<Load> {
  const job = await startableLoad(ask, load, jobs, signal);
  const id = scheduleIdOf(job, schedule);
  if (job.load.schedules.some((current) => current.name === schedule && current.on === on)) {
    return job.load;
  }
  const { repositoryLocationName, repositoryName } = job.selector;
  const question = on
    ? {
        query: SWITCH_ON,
        variables: { selector: { repositoryLocationName, repositoryName, scheduleName: schedule } },
      }
    : { query: SWITCH_OFF, variables: { id } };
  const { switched } = await ask({ ...question, signal }, Switched);
  if (switched.__typename === "ScheduleNotFoundError") {
    throw new CommandError("not_found", `${load} has no schedule named ${schedule}.`);
  }
  if (switched.__typename === "UnauthorizedError") {
    throw new CommandError("forbidden", `Dagster did not allow switching ${schedule}.`);
  }
  if (switched.__typename !== "ScheduleStateResult") {
    throw new CommandError(
      "upstream",
      `Dagster didn't switch ${schedule} (${switched.__typename}).`,
    );
  }
  return (await startableLoad(ask, load, jobs, signal)).load;
}

/**
 * Dagster answers a reload only once the code location has loaded every definition again, which
 * takes about 20 seconds on a client's ingestion location and longer behind another reload.
 */
const RELOAD_TIMEOUT_MS = 60_000;

/** Reloads the code location, and says whether its definitions loaded again. */
async function reload(
  ask: Ask,
  location: string,
  signal: AbortSignal | undefined,
): Promise<ReloadOutcome> {
  const { reloaded } = await ask(
    { query: RELOAD, variables: { location }, signal, timeoutMs: RELOAD_TIMEOUT_MS },
    Reloaded,
  );
  if (reloaded.__typename !== "WorkspaceLocationEntry") {
    return { ok: false, reason: reasonOf(reloaded.message) };
  }
  const loaded = reloaded.locationOrLoadError;
  const outcome: ReloadOutcome =
    loaded?.__typename === "PythonError"
      ? { ok: false, reason: reasonOf(loaded.message, loaded.causes) }
      : { ok: true };
  return outcome;
}

/**
 * Reloads the location, then checks its loads show the change `settled` looks for. A Dagster
 * that serves definitions it loaded once, as `dagster api grpc` does, reloads without reading
 * client.yaml again, so the check catches a change that didn't take.
 */
async function reloadUntil(
  dagster: Lister,
  { location, settled, only }: ReloadUntil,
  jobs: PipelineJobs | undefined,
  signal: AbortSignal | undefined,
): Promise<ReloadOutcome> {
  const outcome = await reload(dagster.ask, location, signal);
  if (!outcome.ok) {
    return outcome;
  }
  const loads = await readLoads(dagster, jobs, signal, only);
  if (settled(loads)) {
    return only === undefined || !loads[0] ? outcome : { ok: true, load: loads[0] };
  }
  return {
    ok: false,
    reason:
      "Its code location reloaded with the schedule as it was, so it may not read client.yaml again on a reload.",
  };
}

async function readLoads(
  dagster: Lister,
  jobs: PipelineJobs | undefined,
  signal: AbortSignal | undefined,
  only: string | undefined,
  failed?: (failure: LocationFailure) => void,
): Promise<Load[]> {
  if (only === undefined) {
    return listableLoads(
      (await listJobs(dagster, signal, failed)).map(({ load }) => load),
      jobs,
    );
  }
  const job = await findLoadJob(dagster.ask, only, jobs, signal);
  return job === undefined ? [] : [job.load];
}

/**
 * The loads of one Dagster. Failures name the load and the setting,
 * never a setting's value.
 */
export function loadsThrough(dagster: Lister, readJobs?: ReadJobs): LoadRunner {
  const { ask } = dagster;
  return {
    list: async (signal, only, failed) =>
      readLoads(dagster, await readJobs?.(), signal, only, failed),
    locations: async (signal) => listLocations(ask, signal),
    start: async ({ load, settings, tags, schedule }: LoadStart, signal) => {
      const job = await startableLoad(ask, load, await readJobs?.(), signal);
      return schedule === undefined
        ? launch(ask, job, { settings, tags }, signal)
        : launchAs(ask, job, { schedule, tags }, signal);
    },
    switchSchedule: async (change, signal) =>
      switchSchedule(ask, change, await readJobs?.(), signal),
    reload: async (until, signal) => reloadUntil(dagster, until, await readJobs?.(), signal),
  };
}
