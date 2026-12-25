// Job discovery and launch over Dagster's GraphQL transport. Loads, draft checks, and
// lookup and drop jobs use the same selectors and launch-result handling.
import Type, { type Static } from "typebox";
import { CommandError } from "../errors.ts";
import type { LoadRun, LoadStart, LocationFailure } from "../loads/runner.ts";
import { scheduledStart } from "./as-schedule.ts";
import type { Ask } from "./ask.ts";
import { runOf } from "./job-runs.ts";
import {
  Job,
  Named,
  Repositories,
  isStartable,
  placeOf,
  runConfigOf,
  runnersOf,
  startableOf,
  startables,
  type Startable,
} from "./jobs.ts";
import { newestRuns, recentRuns, type RunMemory } from "./recent-runs.ts";
import { oneLine, reasonOf } from "./run-logs.ts";
import { LocationResult, tagList } from "./reply.ts";
import { LIST, NAMES, ONE_JOB, START } from "./queries.ts";

const Listed = Type.Object({
  workspaceOrError: Type.Optional(
    Type.Object({
      locationEntries: Type.Optional(
        Type.Array(Type.Object({ name: Type.String(), locationOrLoadError: LocationResult })),
      ),
    }),
  ),
  repositoriesOrError: Type.Object({
    __typename: Type.String(),
    nodes: Type.Optional(Repositories),
  }),
});

const Names = Type.Object({
  repositoriesOrError: Type.Object({ __typename: Type.String(), nodes: Type.Optional(Named) }),
});

const OneJob = Type.Object({
  pipelineOrError: Type.Union([
    Type.Object({ ...Job.properties, __typename: Type.Literal("Pipeline") }),
    Type.Object({ __typename: Type.String(), message: Type.Optional(Type.String()) }),
  ]),
});

const Started = Type.Object({
  launchRun: Type.Object({
    __typename: Type.String(),
    run: Type.Optional(Type.Object({ runId: Type.String(), status: Type.String() })),
    errors: Type.Optional(Type.Array(Type.Object({ message: Type.String() }))),
  }),
});

/** The Dagster whose loads are listed, and what the last list of them found. */
export interface Lister {
  readonly ask: Ask;
  readonly memory: RunMemory;
}

export async function listJobs(
  { ask, memory }: Lister,
  signal: AbortSignal | undefined,
  failed?: (failure: LocationFailure) => void,
): Promise<Startable[]> {
  const [{ repositoriesOrError, workspaceOrError }, newest] = await Promise.all([
    ask({ query: LIST, signal }, Listed),
    newestRuns(ask, signal),
  ]);
  if (repositoriesOrError.nodes === undefined) {
    throw new CommandError("upstream", "Dagster couldn't list its jobs.");
  }
  // Dagster silently omits failed locations from repositoriesOrError.
  for (const { name, locationOrLoadError: error } of workspaceOrError?.locationEntries ?? []) {
    if (error?.__typename === "PythonError") {
      const location = oneLine(name);
      const reason = reasonOf(error.message, error.causes);
      const recovery = reason.includes(".schedule.audits.")
        ? " Restore the previous Connectors version, repair the audit calendar in Dipper, then upgrade again."
        : "";
      failed?.({
        location,
        message: `Dipper Connectors failed to load ${location}: ${reason}${recovery}`,
      });
    }
  }
  const { nodes } = repositoriesOrError;
  return startables(nodes, await recentRuns(ask, runnersOf(nodes), { newest, memory }, signal));
}

/** Every repository's jobs by name and tags. `what` names what was asked for, for the refusal. */
async function namedJobs(
  ask: Ask,
  what: string,
  signal: AbortSignal | undefined,
): Promise<Static<typeof Named>> {
  const { repositoriesOrError } = await ask({ query: NAMES, signal }, Names);
  if (repositoriesOrError.nodes === undefined) {
    throw new CommandError("upstream", `Dagster couldn't list its ${what}.`);
  }
  return repositoriesOrError.nodes;
}

/** Every code location Dagster has loaded, in its order, each once. */
export async function listLocations(ask: Ask, signal: AbortSignal | undefined): Promise<string[]> {
  const repositories = await namedJobs(ask, "code locations", signal);
  return [...new Set(repositories.map(({ location }) => location.name))];
}

/** Starts the job with the settings and tags; startedRun reads Dagster's answer. */
export async function launch(
  ask: Ask,
  job: Startable,
  { settings, tags }: Pick<LoadStart, "settings" | "tags">,
  signal: AbortSignal | undefined,
): Promise<LoadRun> {
  const params = {
    selector: job.selector,
    runConfigData: runConfigOf(job, settings),
    executionMetadata: { tags: tagList(tags) },
  };
  const started = await ask({ query: START, variables: { params }, signal }, Started);
  return startedRun(job.load.name, started);
}

/** Starts the run the load's schedule would start now, with the person's tags beside its own. */
export async function launchAs(
  ask: Ask,
  job: Startable,
  { schedule, tags }: { readonly schedule: string; readonly tags: LoadStart["tags"] },
  signal: AbortSignal | undefined,
): Promise<LoadRun> {
  const planned = await scheduledStart(ask, job, schedule, signal);
  const params = {
    selector: planned.assetSelection
      ? { ...job.selector, assetSelection: planned.assetSelection }
      : job.selector,
    runConfigData: planned.runConfigYaml,
    executionMetadata: { tags: [...planned.tags, ...tagList(tags)] },
  };
  const started = await ask({ query: START, variables: { params }, signal }, Started);
  return startedRun(job.load.name, started);
}

export const noLoad = (load: string): CommandError =>
  new CommandError("not_found", `There is no load named ${load}.`);

/**
 * The settings Dagster's messages name, each by the last part of its path, such as workers in
 * root:ops:raw__shop__orders_raw:config:workers. The messages quote values, so only names leave.
 */
function refusedSettings(errors: readonly { readonly message: string }[]): string {
  const names = errors.flatMap(({ message }) => /path [\w:]*:(\w+)/.exec(message)?.[1] ?? []);
  return [...new Set(names)].join(", ");
}

/** What Dagster answered a start with, as a run or as the reason it started none. */
function startedRun(load: string, { launchRun }: Static<typeof Started>): LoadRun {
  if (launchRun.run !== undefined) {
    return runOf(launchRun.run);
  }
  if (launchRun.__typename === "RunConfigValidationInvalid") {
    const names = refusedSettings(launchRun.errors ?? []);
    const which = names === "" ? "" : `: ${names}`;
    throw new CommandError("invalid_input", `Dagster refused the settings of ${load}${which}.`);
  }
  if (launchRun.__typename === "PipelineNotFoundError") {
    throw noLoad(load);
  }
  if (launchRun.__typename === "UnauthorizedError") {
    throw new CommandError("forbidden", `Dagster did not allow starting ${load}.`);
  }
  throw new CommandError("upstream", `Dagster didn't start ${load} (${launchRun.__typename}).`);
}

/**
 * The startable job of that name, as Dagster has it now, or undefined when it has none. It finds
 * the job's repository from the jobs' names alone, then reads that one job in full.
 */
export async function findJob(
  ask: Ask,
  name: string,
  signal: AbortSignal | undefined,
): Promise<Startable | undefined> {
  const place = placeOf(await namedJobs(ask, "jobs", signal), name);
  if (place === undefined) {
    return undefined;
  }
  const selector = {
    repositoryLocationName: place.location.name,
    repositoryName: place.name,
    pipelineName: name,
  };
  const variables = { selector };
  const { pipelineOrError: job } = await ask({ query: ONE_JOB, variables, signal }, OneJob);
  if (job.__typename === "PipelineNotFoundError") {
    return undefined;
  }
  if (!("runs" in job)) {
    throw new CommandError("upstream", `Dagster couldn't read ${name} (${job.__typename}).`);
  }
  // A reload can change the job between the name lookup and the full read.
  return job.name === name && isStartable(job) ? startableOf(place, job) : undefined;
}

/** Starts the job named, or refuses with `missing` where Dagster has none. */
export async function startJob(
  ask: Ask,
  name: string,
  work: Pick<LoadStart, "settings" | "tags">,
  missing: string,
  signal: AbortSignal | undefined,
): Promise<LoadRun> {
  const job = await findJob(ask, name, signal);
  if (job === undefined) {
    throw new CommandError("not_set_up", missing);
  }
  return launch(ask, job, work, signal);
}
