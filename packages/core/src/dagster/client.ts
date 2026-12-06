// Lists and starts loads, and starts and reads dbt drafts' checks, through Dagster's GraphQL API
// (concept/data-stack.md#loading). The only
// module that calls Dagster; oxlint.config.ts allows fetch here. Dagster's API has no sign-in, so
// its address is one only the stack's own network reaches.
import type { DagsterReads } from "./reads.ts";
import Type, { type Static, type TSchema } from "typebox";
import { Value } from "typebox/value";
import { CommandError } from "../errors.ts";
import { noReply, within, type Upstream } from "../upstream.ts";
import type {
  Load,
  LoadRun,
  LoadRunner,
  LoadStart,
  Reloaded as ReloadOutcome,
  ReloadUntil,
  ScheduleSwitch,
} from "../loads/runner.ts";
import { CHECK_JOB, RULES_JOB, type DbtChecks } from "../dbt/checks.ts";
import {
  AFTER_TRIM,
  TRIM_APPLY,
  TRIM_JOB,
  trimApplyKey,
  type Drops,
} from "../loads/drop-runner.ts";
import { DBT_BUILD_JOB, NON_LOAD_JOB_NAMES } from "../loads/pipelines-jobs.ts";
import { checkFilter, readCheck, latestCheck } from "./checks.ts";
import { PIPE_CHECK_JOB, type PipeChecks } from "../pipes/checks.ts";
import { latestPipeCheck, pipeCheckFilter } from "./pipe-checks.ts";
import type { Lookups } from "../sources/table-option.ts";
import { lookedUp, runFilter } from "./lookups.ts";
import {
  Job,
  Named,
  placeOf,
  Repositories,
  runConfigOf,
  startableOf,
  startables,
  type Startable,
} from "./jobs.ts";
import { scheduledStart, scheduleIdOf } from "./as-schedule.ts";
import { runOf } from "./job-runs.ts";
import { readsThrough } from "./overview.ts";
import { finishedTrimApplies, latestTaggedRun, runsThrough, trimRevisions } from "./runs.ts";
import type { Runs } from "../loads/run-reader.ts";
import { historiesThrough } from "./history.ts";
import type { LoadHistories } from "../loads/history.ts";
import { LIST, NAMES, ONE_JOB, RELOAD, START, SWITCH_OFF, SWITCH_ON } from "./queries.ts";

/** Dagster answers a listing or queues a run within seconds. */
const TIMEOUT_MS = 15_000;

const Switched = Type.Object({
  data: Type.Object({
    switched: Type.Object({ __typename: Type.String(), message: Type.Optional(Type.String()) }),
  }),
});

const Reloaded = Type.Object({
  data: Type.Object({
    reloaded: Type.Object({
      __typename: Type.String(),
      message: Type.Optional(Type.String()),
      locationOrLoadError: Type.Optional(
        Type.Union([
          Type.Null(),
          Type.Object({
            __typename: Type.String(),
            message: Type.Optional(Type.String()),
            causes: Type.Optional(Type.Array(Type.Object({ message: Type.String() }))),
          }),
        ]),
      ),
    }),
  }),
});

const Listed = Type.Object({
  data: Type.Object({
    repositoriesOrError: Type.Object({
      __typename: Type.String(),
      nodes: Type.Optional(Repositories),
    }),
  }),
});

const Names = Type.Object({
  data: Type.Object({
    repositoriesOrError: Type.Object({ __typename: Type.String(), nodes: Type.Optional(Named) }),
  }),
});

const OneJob = Type.Object({
  data: Type.Object({
    pipelineOrError: Type.Union([
      Type.Object({ ...Job.properties, __typename: Type.Literal("Pipeline") }),
      Type.Object({ __typename: Type.String(), message: Type.Optional(Type.String()) }),
    ]),
  }),
});

const Started = Type.Object({
  data: Type.Object({
    launchRun: Type.Object({
      __typename: Type.String(),
      run: Type.Optional(Type.Object({ runId: Type.String(), status: Type.String() })),
      errors: Type.Optional(Type.Array(Type.Object({ message: Type.String() }))),
    }),
  }),
});

function dagsterUpstream(url: string): Upstream {
  return {
    name: "Dagster",
    timedOut: "Dagster didn't answer within 15 seconds.",
    unreachable: `Can't reach Dagster at ${url}.`,
  };
}

interface Question {
  readonly query: string;
  readonly variables?: unknown;
  readonly signal: AbortSignal | undefined;
}

/** Asks Dagster one question and reads its reply as the schema says. */
async function ask<T extends TSchema>(
  url: string,
  { query, variables, signal }: Question,
  schema: T,
): Promise<Static<T>> {
  const response = await fetch(`${url}/graphql`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query, variables }),
    signal: within(TIMEOUT_MS, signal),
  }).catch((error: unknown) => {
    throw noReply(dagsterUpstream(url), error, signal);
  });
  if (!response.ok) {
    throw new CommandError("upstream", `Dagster failed (${String(response.status)}).`);
  }
  const reply: unknown = await response.json().catch((error: unknown) => {
    throw new CommandError("upstream", "Dagster sent a reply that isn't JSON.", { cause: error });
  });
  if (!Value.Check(schema, reply)) {
    throw new CommandError("upstream", "Dagster sent a reply Dipper can't read.");
  }
  return reply;
}

async function listed(url: string, signal: AbortSignal | undefined): Promise<Startable[]> {
  const { data } = await ask(url, { query: LIST, signal }, Listed);
  if (data.repositoriesOrError.nodes === undefined) {
    throw new CommandError("upstream", "Dagster couldn't list its jobs.");
  }
  return startables(data.repositoriesOrError.nodes);
}

/** Every code location Dagster has loaded, in its order, each once. */
async function locations(url: string, signal: AbortSignal | undefined): Promise<string[]> {
  const { repositoriesOrError } = (await ask(url, { query: NAMES, signal }, Names)).data;
  if (repositoriesOrError.nodes === undefined) {
    throw new CommandError("upstream", "Dagster couldn't list its code locations.");
  }
  return [...new Set(repositoriesOrError.nodes.map(({ location }) => location.name))];
}

/** Whether only a dedicated command may start this job. */
function nonLoad(job: string, dropJobs: ReadonlySet<string> | undefined): boolean {
  return NON_LOAD_JOB_NAMES.has(job) || dropJobs?.has(job) === true;
}

/** A run's tags as Dagster takes them. */
const tagList = (tags: Readonly<Record<string, string>>) =>
  Object.entries(tags).map(([key, value]) => ({ key, value }));

/** Starts the job with the settings and tags; startedRun reads Dagster's answer. */
async function launch(
  url: string,
  job: Startable,
  { settings, tags }: Pick<LoadStart, "settings" | "tags">,
  signal: AbortSignal | undefined,
): Promise<LoadRun> {
  const params = {
    selector: job.selector,
    runConfigData: runConfigOf(job, settings),
    executionMetadata: { tags: tagList(tags) },
  };
  const { data } = await ask(url, { query: START, variables: { params }, signal }, Started);
  return startedRun(job.load.name, data);
}

/** Starts the run the load's schedule would start now, with the person's tags beside its own. */
async function launchAs(
  url: string,
  job: Startable,
  { schedule, tags }: { readonly schedule: string; readonly tags: LoadStart["tags"] },
  signal: AbortSignal | undefined,
): Promise<LoadRun> {
  const planned = await scheduledStart(
    async (question, schema) => ask(url, question, schema),
    job,
    schedule,
    signal,
  );
  const params = {
    selector: job.selector,
    runConfigData: planned.config,
    executionMetadata: { tags: [...planned.tags, ...tagList(tags)] },
  };
  const { data } = await ask(url, { query: START, variables: { params }, signal }, Started);
  return startedRun(job.load.name, data);
}

const noLoad = (load: string): CommandError =>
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
function startedRun(load: string, { launchRun }: Static<typeof Started>["data"]): LoadRun {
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
async function findJob(
  url: string,
  name: string,
  signal: AbortSignal | undefined,
): Promise<Startable | undefined> {
  const { repositoriesOrError } = (await ask(url, { query: NAMES, signal }, Names)).data;
  if (repositoriesOrError.nodes === undefined) {
    throw new CommandError("upstream", "Dagster couldn't list its jobs.");
  }
  const place = placeOf(repositoriesOrError.nodes, name);
  if (place === undefined) {
    return undefined;
  }
  const selector = {
    repositoryLocationName: place.location.name,
    repositoryName: place.name,
    pipelineName: name,
  };
  const variables = { selector };
  const { pipelineOrError: job } = (await ask(url, { query: ONE_JOB, variables, signal }, OneJob))
    .data;
  if (job.__typename === "PipelineNotFoundError") {
    return undefined;
  }
  if (!("runs" in job)) {
    throw new CommandError("upstream", `Dagster couldn't read ${name} (${job.__typename}).`);
  }
  return startableOf(place, job);
}

/** The load by its name, as Dagster has it now. */
async function startable(
  url: string,
  load: string,
  dropJobs: ReadonlySet<string> | undefined,
  signal: AbortSignal | undefined,
) {
  const job = nonLoad(load, dropJobs) ? undefined : await findJob(url, load, signal);
  if (job === undefined) {
    throw noLoad(load);
  }
  return job;
}

/** Returns the current load, switching the named schedule and refreshing the load if needed. */
async function switchSchedule(
  url: string,
  { load, schedule, on }: ScheduleSwitch,
  dropJobs: ReadonlySet<string> | undefined,
  signal: AbortSignal | undefined,
): Promise<Load> {
  const job = await startable(url, load, dropJobs, signal);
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
  const { switched } = (await ask(url, { ...question, signal }, Switched)).data;
  if (switched.__typename === "ScheduleNotFoundError") {
    throw new CommandError("not_found", `${load} has no schedule named ${schedule}.`);
  }
  if (switched.__typename !== "ScheduleStateResult") {
    throw new CommandError(
      "upstream",
      `Dagster didn't switch ${schedule} (${switched.__typename}).`,
    );
  }
  return (await startable(url, load, dropJobs, signal)).load;
}

/**
 * Why a reload failed, in one line: the error the definitions raised, such as a client.yaml
 * setting Pipelines refused, or else the first line of Dagster's message. Never a stack trace.
 */
function reasonOf(
  message: string | undefined,
  causes: readonly { message: string }[] = [],
): string {
  const firstLine = (text: string | undefined) =>
    text
      ?.split("\n")
      .map((line) => line.trim())
      .find((line) => line !== "");
  return firstLine(causes.at(-1)?.message) ?? firstLine(message) ?? "Dagster gave no reason.";
}

/** Reloads the code location, and says whether its definitions loaded again. */
async function reload(
  url: string,
  location: string,
  signal: AbortSignal | undefined,
): Promise<ReloadOutcome> {
  const { reloaded } = (
    await ask(url, { query: RELOAD, variables: { location }, signal }, Reloaded)
  ).data;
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
  url: string,
  { location, settled }: ReloadUntil,
  signal: AbortSignal | undefined,
): Promise<ReloadOutcome> {
  const outcome = await reload(url, location, signal);
  if (!outcome.ok || settled((await listed(url, signal)).map(({ load }) => load))) {
    return outcome;
  }
  return {
    ok: false,
    reason:
      "Its code location reloaded with the schedule as it was, so it may not read client.yaml again on a reload.",
  };
}

/**
 * The loads of the Dagster whose webserver is at `url`, such as http://127.0.0.1:3000. Failures
 * name the load and the setting, never a setting's value.
 */
export function dagsterLoads(
  url: string,
  readDropJobs?: () => Promise<ReadonlySet<string>>,
): LoadRunner {
  return {
    list: async (signal) => {
      const dropJobs = await readDropJobs?.();
      return (await listed(url, signal))
        .map(({ load }) => load)
        .filter(({ name }) => !nonLoad(name, dropJobs));
    },
    locations: async (signal) => locations(url, signal),
    start: async ({ load, settings, tags, schedule }: LoadStart, signal) => {
      const job = await startable(url, load, await readDropJobs?.(), signal);
      return schedule === undefined
        ? launch(url, job, { settings, tags }, signal)
        : launchAs(url, job, { schedule, tags }, signal);
    },
    switchSchedule: async (change, signal) =>
      switchSchedule(url, change, await readDropJobs?.(), signal),
    reload: async (until, signal) => reloadUntil(url, until, signal),
  };
}

/** The checks of dbt drafts that Pipelines' `name` job runs on the Dagster at `url`. */
function checkJob(url: string, name: string): Omit<DbtChecks, "rules"> {
  return {
    start: async ({ ref, name: build, tags }, signal) => {
      const job = await findJob(url, name, signal);
      if (job === undefined) {
        throw new CommandError(
          "not_set_up",
          `Dagster has no ${name} job, so it can't check dbt drafts. Pipelines adds it.`,
        );
      }
      return launch(url, job, { settings: { ref, name: build }, tags }, signal);
    },
    latest: async (model, signal) => {
      const variables = checkFilter(model, name);
      return latestCheck(
        await readCheck(async (question, schema) => ask(url, question, schema), variables, signal),
      );
    },
  };
}

/**
 * The checks of dbt drafts on the Dagster at `url`: Pipelines' dbt_check job, and its dbt_rules
 * job, which runs only the model checks.
 */
export function dagsterChecks(url: string): DbtChecks {
  return { ...checkJob(url, CHECK_JOB), rules: checkJob(url, RULES_JOB) };
}

/** The checks of pipe drafts that Pipelines' source_check job runs on the Dagster at `url`. */
export function dagsterPipeChecks(url: string): PipeChecks {
  return {
    start: async ({ ref, name, tags }, signal) => {
      const job = await findJob(url, PIPE_CHECK_JOB, signal);
      if (job === undefined) {
        throw new CommandError(
          "not_set_up",
          `Dagster has no ${PIPE_CHECK_JOB} job, so it can't check pipes. Pipelines adds it where the client repo is mounted.`,
        );
      }
      return launch(url, job, { settings: { ref, name }, tags }, signal);
    },
    latest: async (pipe, signal) => {
      const variables = pipeCheckFilter(pipe);
      return latestPipeCheck(
        await readCheck(async (question, schema) => ask(url, question, schema), variables, signal),
      );
    },
  };
}

/** Pipelines' lookup jobs on the Dagster at `url`, such as the one that lists a spreadsheet's tabs. */
export function dagsterLookups(url: string): Lookups {
  return {
    start: async (name, settings, tags, signal) => {
      const job = await findJob(url, name, signal);
      if (job === undefined) {
        throw new CommandError(
          "not_set_up",
          `Dagster has no ${name} job. Upgrade Pipelines to a version that has it.`,
        );
      }
      return launch(url, job, { settings, tags }, signal);
    },
    read: async (run, entry, signal) =>
      lookedUp(
        await readCheck(
          async (question, schema) => ask(url, question, schema),
          runFilter(run),
          signal,
        ),
        entry,
      ),
  };
}

/** Pipelines' jobs on the Dagster at `url` that delete what a name owns. */
export function dagsterDrops(url: string): Drops {
  return {
    finishedTrimApplies: (signal) =>
      finishedTrimApplies(async (question, schema) => ask(url, question, schema), signal),
    trimRevisions: async (id, signal) =>
      trimRevisions(async (question, schema) => ask(url, question, schema), id, signal),
    startTrim: async ({ job: name, settings, tags }, signal) => {
      const job = await findJob(url, name, signal);
      if (job === undefined) {
        throw new CommandError(
          "not_set_up",
          `Dagster has no ${name}. Update Pipelines to trim history.`,
        );
      }
      return launch(url, job, { settings, tags }, signal);
    },
    trimBuild: async (receipt, signal) =>
      latestTaggedRun(
        async (question, schema) => ask(url, question, schema),
        DBT_BUILD_JOB,
        { key: AFTER_TRIM, value: receipt },
        signal,
      ),
    latestTrim: async (source, cutoff, signal) =>
      latestTaggedRun(
        async (question, schema) => ask(url, question, schema),
        TRIM_JOB,
        { key: TRIM_APPLY, value: trimApplyKey(source, cutoff) },
        signal,
      ),
    start: async ({ job: name, setting }, value, tags, signal) => {
      const job = await findJob(url, name, signal);
      if (job === undefined) {
        throw new CommandError(
          "not_set_up",
          `Dagster has no ${name} job. Pipelines adds it in the release whose contract.json lists it under drop_jobs.`,
        );
      }
      return launch(url, job, { settings: { [setting]: value }, tags }, signal);
    },
  };
}

/** Every run in flight on the Dagster at `url`, one run by id, and cancelling one. */
export function dagsterRuns(url: string): Runs {
  return runsThrough(async (question, schema) => ask(url, question, schema));
}

/** The history loads of the loads of the Dagster at `url`: its backfills of their days. */
export function dagsterHistory(
  url: string,
  readDropJobs?: () => Promise<ReadonlySet<string>>,
): LoadHistories {
  return historiesThrough(
    url,
    async (question, schema) => ask(url, question, schema),
    async (load, signal) => startable(url, load, await readDropJobs?.(), signal),
  );
}

/** Every job, schedule, sensor, and asset the Dagster at `url` lists. */
export function dagsterReads(url: string): DagsterReads {
  return readsThrough(async (question, schema) => ask(url, question, schema));
}

/** What the load, run, and check commands reach Dagster through, where the stack has one. */
export interface DagsterPorts {
  /** Lists and starts loads for load.*. Unset where there is no Dagster, and load.* says so. */
  readonly loads: LoadRunner | undefined;
  /** Reads, starts, and stops loads' history loads for load.history.*. Unset where there is no Dagster. */
  readonly histories: LoadHistories | undefined;
  /** Reads and cancels Dagster's runs for run.*. Unset where there is no Dagster. */
  readonly runs: Runs | undefined;
  /** Reads every job, sensor, and asset for dagster.*. Unset where there is no Dagster. */
  readonly dagster: DagsterReads | undefined;
  /** Starts and reads dbt drafts' checks for draft.check. Unset where there is no Dagster. */
  readonly dbtChecks: DbtChecks | undefined;
  /** Starts and reads pipe drafts' checks for draft.check. Unset where there is no Dagster. */
  readonly pipeChecks: PipeChecks | undefined;
  /** Runs Pipelines' lookup jobs for source.table.options. Unset where there is no Dagster. */
  readonly lookups: Lookups | undefined;
  /** Starts Pipelines' jobs that delete by name. Unset where there is no Dagster. */
  readonly drops: Drops | undefined;
}

/** Every Dagster port for a stack whose Dagster webserver is at `url`. */
export function dagsterPorts(
  url: string,
  readDropJobs?: () => Promise<ReadonlySet<string>>,
): DagsterPorts {
  return {
    loads: dagsterLoads(url, readDropJobs),
    histories: dagsterHistory(url, readDropJobs),
    runs: dagsterRuns(url),
    dagster: dagsterReads(url),
    dbtChecks: dagsterChecks(url),
    pipeChecks: dagsterPipeChecks(url),
    lookups: dagsterLookups(url),
    drops: dagsterDrops(url),
  };
}
