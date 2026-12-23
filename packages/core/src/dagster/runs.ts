// Reads Dagster's runs in flight, its queue's limits, and one run by id, and cancels a run
// (runs.ts). client.ts asks; this file says what to ask and reads the reply.
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { parse } from "yaml";
import { CommandError } from "../errors.ts";
import {
  TRIM_APPLY,
  TRIM_CHECK_JOB,
  TRIM_CHECK_REPORT_STEP,
  TRIM_JOB,
  TRIM_REPORT_STEP,
  TRIM_WARNINGS,
  type FinishedTrimApply,
  type TrimRevisions,
} from "../loads/drop-runner.ts";
import type {
  Canceled,
  OneRun,
  RunHistory,
  RunList,
  Runs,
  RunWindow,
} from "../loads/run-reader.ts";
import type { LoadRun } from "../loads/runner.ts";
import { partitionRangeOf } from "./history-days.ts";
import { instant, runOf } from "./job-runs.ts";
import { BACKFILL_TAG, factsOf, queueOf, type QueueLimits, type TagLimit } from "./queue.ts";
import type { Ask } from "./ask.ts";
import { ENTRY, EventPage, FIRST_EVENTS, reportPages, type ReportEvent } from "./run-events.ts";
import { detailsOf } from "./overview.ts";
import { oneLine, raisedLine, runLog } from "./run-logs.ts";
import { Tags } from "./schedules.ts";

const RUN =
  "runId status jobName creationTime startTime endTime hasTerminatePermission tags { key value }";

const FLIGHT_SIZE = 200;
const FLIGHT = `query Flight($cursor: String, $limit: Int!) {
  flight: runsOrError(
    filter: { statuses: [QUEUED, NOT_STARTED, STARTING, STARTED, CANCELING] }
    cursor: $cursor, limit: $limit
  ) {
    __typename
    ... on Runs { results { ${RUN} } }
  }
  instance { runQueueConfig { maxConcurrentRuns tagConcurrencyLimitsYaml } }
}`;

const USUAL = `query Usual($job: String!) {
  succeeded: runsOrError(filter: { pipelineName: $job, statuses: [SUCCESS] }, limit: 1) {
    __typename
    ... on Runs { results { startTime endTime } }
  }
}`;

const PEEK = `query RunStatus($id: ID!) {
  runOrError(runId: $id) {
    __typename
    ... on Run { ${RUN} }
  }
}`;

const ONE = `query Run($id: ID!) {
  runOrError(runId: $id) {
    __typename
    ... on Run {
      ${RUN}
      ${FIRST_EVENTS}
    }
  }
}
${ENTRY}`;

/** How many runs one window lists. */
const WINDOW_LIMIT = 500;

const WINDOW = `query Window($filter: RunsFilter!, $limit: Int!, $cursor: String) {
  runsOrError(filter: $filter, limit: $limit, cursor: $cursor) {
    __typename
    ... on Runs { results { ${RUN} } }
  }
}`;

const CANCEL = `mutation Cancel($id: String!) {
  terminateRun(runId: $id) {
    __typename
    ... on TerminateRunFailure { message }
    ... on RunNotFoundError { message }
    ... on PythonError { message }
  }
}`;

const Seconds = Type.Optional(Type.Union([Type.Number(), Type.Null()]));

const Listed = Type.Object({
  runId: Type.String(),
  status: Type.String(),
  jobName: Type.String(),
  creationTime: Type.Number(),
  startTime: Seconds,
  endTime: Seconds,
  hasTerminatePermission: Type.Boolean(),
  tags: Tags,
});

const Succeeded = Type.Object({
  data: Type.Object({
    succeeded: Type.Object({
      __typename: Type.String(),
      results: Type.Optional(Type.Array(Type.Object({ startTime: Seconds, endTime: Seconds }))),
    }),
  }),
});

const Flight = Type.Object({
  data: Type.Object({
    flight: Type.Object({
      __typename: Type.String(),
      results: Type.Optional(Type.Array(Listed)),
    }),
    instance: Type.Object({
      runQueueConfig: Type.Optional(
        Type.Union([
          Type.Null(),
          Type.Object({
            maxConcurrentRuns: Type.Number(),
            tagConcurrencyLimitsYaml: Type.Optional(Type.Union([Type.String(), Type.Null()])),
          }),
        ]),
      ),
    }),
  }),
});

const Window = Type.Object({
  data: Type.Object({
    runsOrError: Type.Object({
      __typename: Type.String(),
      results: Type.Optional(Type.Array(Listed)),
    }),
  }),
});

const Peek = Type.Object({
  data: Type.Object({
    runOrError: Type.Union([
      Type.Object({ ...Listed.properties, __typename: Type.Literal("Run") }),
      Type.Object({ __typename: Type.String() }),
    ]),
  }),
});

const One = Type.Object({
  data: Type.Object({
    runOrError: Type.Union([
      Type.Object({
        ...Listed.properties,
        __typename: Type.Literal("Run"),
        eventConnection: EventPage,
      }),
      Type.Object({ __typename: Type.String() }),
    ]),
  }),
});

const Stopped = Type.Object({
  data: Type.Object({
    terminateRun: Type.Object({
      __typename: Type.String(),
      message: Type.Optional(Type.String()),
    }),
  }),
});

/** A tag limit as Dagster's instance settings write one. */
const WrittenLimit = Type.Object({
  key: Type.String(),
  value: Type.Optional(
    Type.Union([Type.String(), Type.Object({ applyLimitPerUniqueValue: Type.Boolean() })]),
  ),
  limit: Type.Number(),
});

/** The queue's tag limits from Dagster's YAML, or none where it can't be read. */
function tagLimitsOf(yaml: string | null | undefined): TagLimit[] {
  const written: unknown = typeof yaml === "string" ? parse(yaml) : [];
  if (!Value.Check(Type.Array(WrittenLimit), written)) {
    return [];
  }
  return written.map(({ key, value, limit }) => ({
    key,
    limit,
    ...(typeof value === "string" ? { value } : {}),
    perValue: typeof value === "object" && value.applyLimitPerUniqueValue,
  }));
}

function limitsOf(
  config: Static<typeof Flight>["data"]["instance"]["runQueueConfig"],
): QueueLimits {
  if (config === undefined || config === null) {
    return { tags: [] };
  }
  const { maxConcurrentRuns: atOnce } = config;
  return {
    // Dagster writes "no limit" as -1.
    ...(atOnce > 0 ? { atOnce } : {}),
    tags: tagLimitsOf(config.tagConcurrencyLimitsYaml),
  };
}

async function usualSeconds(ask: Ask, job: string, signal: AbortSignal | undefined) {
  const {
    data: { succeeded },
  } = await ask({ query: USUAL, variables: { job }, signal }, Succeeded);
  if (succeeded.results === undefined) {
    throw new CommandError(
      "upstream",
      `Dagster couldn't list successes for ${job} (${succeeded.__typename}).`,
    );
  }
  const [last] = succeeded.results;
  return typeof last?.startTime === "number" && typeof last.endTime === "number"
    ? last.endTime - last.startTime
    : undefined;
}

function nextCursor(runs: readonly Static<typeof Listed>[], cursor: string | undefined) {
  const next = runs.length === FLIGHT_SIZE ? runs.at(-1)?.runId : undefined;
  if (next !== undefined && next === cursor) {
    throw new CommandError("upstream", "Dagster returned the same run cursor twice.");
  }
  return next;
}

async function active(ask: Ask, signal: AbortSignal | undefined): Promise<RunList> {
  const runs: Static<typeof Listed>[] = [];
  let cursor: string | undefined;
  let limits: QueueLimits;
  do {
    const variables = { cursor, limit: FLIGHT_SIZE };
    const { data } = await ask({ query: FLIGHT, variables, signal }, Flight);
    const { results } = data.flight;
    if (results === undefined) {
      throw new CommandError(
        "upstream",
        `Dagster couldn't list its runs (${data.flight.__typename}).`,
      );
    }
    limits = limitsOf(data.instance.runQueueConfig);
    runs.push(...results);
    cursor = nextCursor(results, cursor);
  } while (cursor !== undefined);

  const usual = new Map<string, number>();
  for (const job of new Set(runs.map((run) => run.jobName))) {
    const seconds = await usualSeconds(ask, job, signal);
    if (seconds !== undefined) {
      usual.set(job, seconds);
    }
  }
  return queueOf({ runs, limits, usual, now: Date.now() / 1000 });
}

/** The failure's reason: what its job said of it, or else the error Dagster recorded. */
function reasonOf({ error, failureMetadata: reported }: ReportEvent): string | undefined {
  const said = reported?.description;
  return typeof said === "string" && said !== "" ? oneLine(said) : raisedLine(error);
}

/** The step that failed and what its job reported about the failure, or undefined for neither. */
function whereOf({ stepKey, failureMetadata: reported }: ReportEvent): OneRun["failure"] {
  const details = detailsOf(reported?.metadataEntries ?? []);
  const where = {
    ...(typeof stepKey === "string" ? { step: stepKey } : {}),
    ...(Object.keys(details).length > 0 ? { details } : {}),
  };
  return Object.keys(where).length > 0 ? where : undefined;
}

/** Why the run failed, from the first error Dagster recorded. */
function failureOf(events: readonly ReportEvent[]): Pick<OneRun, "reason" | "failure"> {
  const first = events.find((event) => typeof event.error?.message === "string");
  if (first === undefined) {
    return {};
  }
  const reason = reasonOf(first);
  const failure = whereOf(first);
  return {
    ...(reason === undefined ? {} : { reason }),
    ...(failure === undefined ? {} : { failure }),
  };
}

/** The most steps' reports one run gives. */
const MAX_REPORTED = 50;

/**
 * What the run's steps reported: each asset it built, and each step's output that built none, with
 * the details it left. A step that builds an asset reports the same details twice; the asset's
 * are kept.
 */
function reportedOf(events: readonly ReportEvent[]): NonNullable<OneRun["reported"]> {
  const built = events.filter((event) => event.__typename === "MaterializationEvent");
  const steps = new Set(built.map((event) => event.stepKey));
  const outputs = events.filter(
    (event) => event.__typename === "ExecutionStepOutputEvent" && !steps.has(event.stepKey),
  );
  return [...built, ...outputs]
    .map(({ stepKey, assetKey, metadataEntries = [] }) => ({
      ...(typeof stepKey === "string" ? { step: stepKey } : {}),
      ...(assetKey ? { asset: assetKey.path.join("/") } : {}),
      details: detailsOf(metadataEntries),
    }))
    .filter(({ details }) => Object.keys(details).length > 0)
    .slice(0, MAX_REPORTED);
}

function foundRun<T extends { __typename: string; runId: string }>(
  run: T | { __typename: string },
): T | undefined {
  if ("runId" in run) {
    return run;
  }
  if (run.__typename === "RunNotFoundError") {
    return undefined;
  }
  throw new CommandError("upstream", `Dagster couldn't read the run (${run.__typename}).`);
}

function runDetails(run: Static<typeof Listed>): OneRun {
  return {
    ...runOf(run),
    job: run.jobName,
    ...factsOf(run),
    queuedAt: instant(run.creationTime),
  };
}

async function peek(ask: Ask, id: string, signal: AbortSignal | undefined) {
  const { data } = await ask({ query: PEEK, variables: { id }, signal }, Peek);
  const run = foundRun(data.runOrError);
  return run === undefined ? undefined : runDetails(run);
}

async function get(ask: Ask, id: string, signal: AbortSignal | undefined) {
  const { data } = await ask({ query: ONE, variables: { id }, signal }, One);
  const run = foundRun(data.runOrError);
  if (run === undefined) {
    return undefined;
  }
  const events: ReportEvent[] = [];
  let truncated = false;
  for await (const page of reportPages(ask, run, signal)) {
    events.push(
      ...page.events.filter((event) => event.metadataEntries !== undefined || Boolean(event.error)),
    );
    truncated = page.hasMore;
  }
  const takes = await usualSeconds(ask, run.jobName, signal);
  const failed = run.status === "FAILURE" ? failureOf(events) : {};
  const reported = reportedOf(events);
  const one: OneRun = {
    ...runDetails(run),
    ...(takes === undefined ? {} : { usualSeconds: Math.round(takes) }),
    ...failed,
    ...(truncated ? { eventsTruncated: true } : {}),
    ...(reported.length > 0 ? { reported } : {}),
  };
  return one;
}

const seconds = (iso: string): number => new Date(iso).getTime() / 1000;

function historyRunOf(run: Static<typeof Listed>): RunHistory["runs"][number] {
  const backfillId = run.tags.find(({ key }) => key === BACKFILL_TAG)?.value;
  const partitionRange = partitionRangeOf(run.tags);
  return {
    ...runOf(run),
    job: run.jobName,
    ...factsOf(run),
    ...(backfillId === undefined ? {} : { backfillId }),
    ...(partitionRange === undefined ? {} : { partitionRange }),
    queuedAt: instant(run.creationTime),
  };
}

/** The runs that changed since the window opened and were asked for before it closed. */
async function history(
  ask: Ask,
  { since, until, job }: RunWindow,
  signal: AbortSignal | undefined,
): Promise<RunHistory> {
  const filter = {
    updatedAfter: seconds(since),
    ...(until === undefined ? {} : { createdBefore: seconds(until) }),
    ...(job === undefined ? {} : { pipelineName: job }),
  };
  // One more than the limit says whether the window holds more.
  const variables = { filter, limit: WINDOW_LIMIT + 1 };
  const { runsOrError } = (await ask({ query: WINDOW, variables, signal }, Window)).data;
  if (runsOrError.results === undefined) {
    throw new CommandError(
      "upstream",
      `Dagster couldn't list its runs (${runsOrError.__typename}).`,
    );
  }
  return {
    runs: runsOrError.results.slice(0, WINDOW_LIMIT).map(historyRunOf),
    truncated: runsOrError.results.length > WINDOW_LIMIT,
  };
}

async function cancel(ask: Ask, id: string, signal: AbortSignal | undefined): Promise<Canceled> {
  const { terminateRun: stopped } = (
    await ask({ query: CANCEL, variables: { id }, signal }, Stopped)
  ).data;
  if (stopped.__typename === "TerminateRunSuccess") {
    return { canceled: true };
  }
  if (stopped.__typename === "RunNotFoundError") {
    throw new CommandError("not_found", `Dagster has no run ${id}.`);
  }
  if (stopped.__typename === "TerminateRunFailure") {
    return { canceled: false, reason: stopped.message ?? "Dagster gave no reason." };
  }
  if (stopped.__typename === "UnauthorizedError") {
    throw new CommandError("forbidden", `Dagster did not allow canceling run ${id}.`);
  }
  throw new CommandError("upstream", `Dagster didn't cancel the run (${stopped.__typename}).`);
}

/** Dagster's runs, asked through `ask`. */
const Commit = Type.String({ pattern: "^[0-9a-f]{40}$" });

function trimRevisionsOf(
  event: ReportEvent,
  warningsDigest: string | undefined,
): TrimRevisions | undefined {
  const metadata = event.metadataEntries ?? [];
  const revision = metadata.find(({ label }) => label === "revision")?.text;
  const buildRevision = metadata.find(({ label }) => label === "build_revision")?.text;
  if (!Value.Check(Commit, revision)) {
    return undefined;
  }
  return {
    revision,
    ...(warningsDigest === undefined ? {} : { warningsDigest }),
    ...(Value.Check(Commit, buildRevision) ? { buildRevision } : {}),
  };
}

/** Internal commit IDs for this job protocol only. Public run reports still mask opaque values. */
export async function trimRevisions(
  ask: Ask,
  id: string,
  signal?: AbortSignal,
): Promise<TrimRevisions | undefined> {
  const {
    data: { runOrError: run },
  } = await ask({ query: ONE, variables: { id }, signal }, One);
  if (run.__typename !== "Run" || !("eventConnection" in run) || run.status !== "SUCCESS") {
    return undefined;
  }
  const steps = new Map([
    [TRIM_JOB, TRIM_REPORT_STEP],
    [TRIM_CHECK_JOB, TRIM_CHECK_REPORT_STEP],
  ]);
  const step = steps.get(run.jobName);
  if (step === undefined) {
    return undefined;
  }
  for await (const page of reportPages(ask, run, signal)) {
    const output = page.events.find(
      (event) => event.__typename === "ExecutionStepOutputEvent" && event.stepKey === step,
    );
    if (output !== undefined) {
      return trimRevisionsOf(output, run.tags.find(({ key }) => key === TRIM_WARNINGS)?.value);
    }
  }
  return undefined;
}

/** Successful applies written by Dipper, newest first. */
export async function* finishedTrimApplies(
  ask: Ask,
  signal?: AbortSignal,
): AsyncGenerator<FinishedTrimApply> {
  let cursor: string | undefined;
  do {
    const variables = {
      filter: { pipelineName: TRIM_JOB, statuses: ["SUCCESS"] },
      limit: FLIGHT_SIZE,
      cursor,
    };
    const { data } = await ask({ query: WINDOW, variables, signal }, Window);
    const runs = data.runsOrError.results;
    if (runs === undefined) {
      throw new CommandError("upstream", "Dagster couldn't list completed history trims.");
    }
    for (const run of runs) {
      const applyKey = run.tags.find(({ key }) => key === TRIM_APPLY)?.value;
      const { startedBy } = factsOf(run);
      if (applyKey !== undefined && startedBy !== undefined) {
        yield { id: run.runId, startedBy, applyKey };
      }
    }
    cursor = nextCursor(runs, cursor);
  } while (cursor !== undefined);
}

export async function latestTaggedRun(
  ask: Ask,
  job: string,
  tag: Readonly<{ key: string; value: string }>,
  signal?: AbortSignal,
): Promise<LoadRun | undefined> {
  const variables = { filter: { pipelineName: job, tags: [tag] }, limit: 1 };
  const { data } = await ask({ query: WINDOW, variables, signal }, Window);
  const runs = data.runsOrError.results;
  if (runs === undefined) {
    throw new CommandError("upstream", `Dagster couldn't read the latest ${job} run.`);
  }
  const [found] = runs;
  return found === undefined ? undefined : runOf(found);
}

export function runsThrough(ask: Ask): Runs {
  return {
    active: async (signal) => active(ask, signal),
    get: async (id, signal) => get(ask, id, signal),
    peek: async (id, signal) => peek(ask, id, signal),
    history: async (window, signal) => history(ask, window, signal),
    logs: async (id, limit, signal) => runLog(ask, { id, limit }, signal),
    cancel: async (id, signal) => cancel(ask, id, signal),
  };
}
