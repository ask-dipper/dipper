// Reads a load's days and history loads, and starts and cancels history loads, as backfills of the
// load's job (loads/history.ts, docs/dagster-conventions.md#history). client.ts asks; this file says
// what to ask and reads the reply.
import Type, { type Static } from "typebox";
import { CommandError, ifRefused } from "../errors.ts";
import {
  historyGoing,
  type HistoryLoad,
  type HistoryStart,
  type HistoryStarted,
  type LoadHistories,
  type LoadHistory,
} from "../loads/history.ts";
import { mustCancelHistory } from "../loads/connection-allows.ts";
import { loadTitle } from "../loads/titles.ts";
import type { Ask } from "./ask.ts";
import {
  chosenDays,
  daysOf,
  loadedDays,
  partitionRangeOf,
  placesIn,
  runsFor,
  type LoadedSpans,
} from "./history-days.ts";
import { instant } from "./job-runs.ts";
import type { Startable } from "./jobs.ts";
import { STARTED_BY_TAG } from "./queue.ts";
import { Nullable, tagList, Tags, tagValue } from "./reply.ts";

/** How many of a load's history loads load.history lists. */
const NEWEST = 5;

/**
 * The most runs of one history load read to count its days. A run loads a day or a span of days,
 * so this covers years of days.
 */
const MOST_RUNS = 1000;

// A run of a backfill names its day when it loads just one.
const DAY_TAG = "dagster/partition";

// The days a history load loaded are counted from its runs. Dagster's partitionStatusCounts reads
// every run as loading a span once the job has a backfill policy, and fails outright on a backfill
// started before the policy, whose runs each load one day.
const BACKFILL = `fragment Backfill on PartitionBackfill {
  id
  status
  numPartitions
  partitionNames
  timestamp
  endTimestamp
  hasCancelPermission
  tags { key value }
  runs(limit: ${String(MOST_RUNS)}) { status hasTerminatePermission tags { key value } }
}`;

/** The job's tables, its days, and its newest history loads. */
const historyQuery = (fragment: string) => `query History(
  $pipeline: PipelineSelector!
  $repository: RepositorySelector!
  $set: String!
  $limit: Int!
) {
  assetNodes(pipeline: $pipeline) {
    assetKey { path }
    partitionDefinition { type fmt }
    backfillPolicy { maxPartitionsPerRun }
    assetPartitionStatuses {
      __typename
      ... on TimePartitionStatuses { ranges { startKey endKey status } }
    }
  }
  pipelineOrError(params: $pipeline) {
    __typename
    ... on Pipeline {
      partitionKeysOrError { __typename ... on PartitionKeys { partitionKeys } }
    }
    ... on PipelineNotFoundError { message }
    ... on PythonError { message }
  }
  partitionSetOrError(repositorySelector: $repository, partitionSetName: $set) {
    __typename
    ... on PartitionSet { backfills(limit: $limit) { ...Backfill } }
    ... on PartitionSetNotFoundError { message }
    ... on PythonError { message }
  }
}

${fragment}`;

const HISTORY = historyQuery(BACKFILL);
// Starting checks for a conflicting backfill. Fetching every run and its tags here
// would repeat the most expensive part of listing history.
const BEFORE_START = historyQuery("fragment Backfill on PartitionBackfill { id status }");

const ONE = `query HistoryLoad($id: String!) {
  partitionBackfillOrError(backfillId: $id) {
    __typename
    ... on PartitionBackfill { ...Backfill }
    ... on BackfillNotFoundError { message }
    ... on PythonError { message }
  }
}

${BACKFILL}`;

const UNFINISHED = `query Unfinished($id: String!) {
  partitionBackfillOrError(backfillId: $id) {
    __typename
    ... on PartitionBackfill { unfinishedRuns(limit: ${String(MOST_RUNS)}) { runId } }
    ... on BackfillNotFoundError { message }
    ... on PythonError { message }
  }
}`;

const LAUNCH = `mutation Launch($params: LaunchBackfillParams!) {
  launchPartitionBackfill(backfillParams: $params) {
    __typename
    ... on LaunchBackfillSuccess { backfillId }
    ... on PartitionSetNotFoundError { message }
    ... on PartitionKeysNotFoundError { message }
    ... on InvalidSubsetError { message }
    ... on UnauthorizedError { message }
    ... on PythonError { message }
  }
}`;

const CANCEL = `mutation CancelHistory($id: String!) {
  cancelPartitionBackfill(backfillId: $id) {
    __typename
    ... on UnauthorizedError { message }
    ... on PythonError { message }
  }
}`;

const STOP = `mutation StopRuns($ids: [String!]!) {
  terminateRuns(runIds: $ids) {
    __typename
    ... on PythonError { message }
  }
}`;

const Backfill = Type.Object({
  id: Type.String(),
  status: Type.String(),
  numPartitions: Nullable(Type.Integer()),
  partitionNames: Nullable(Type.Array(Type.String())),
  timestamp: Type.Number(),
  endTimestamp: Nullable(Type.Number()),
  hasCancelPermission: Type.Boolean(),
  tags: Tags,
  runs: Type.Array(
    Type.Object({ status: Type.String(), hasTerminatePermission: Type.Boolean(), tags: Tags }),
  ),
});

/** Dagster's answer when it has no such thing, or failed to read it. */
const Refused = Type.Object({ __typename: Type.String(), message: Nullable(Type.String()) });

const AssetNode = Type.Object({
  assetKey: Type.Object({ path: Type.Array(Type.String()) }),
  partitionDefinition: Type.Union([
    Type.Null(),
    Type.Object({ type: Type.String(), fmt: Nullable(Type.String()) }),
  ]),
  backfillPolicy: Type.Union([
    Type.Null(),
    Type.Object({ maxPartitionsPerRun: Type.Union([Type.Null(), Type.Integer()]) }),
  ]),
  assetPartitionStatuses: Type.Object({
    __typename: Type.String(),
    ranges: Type.Optional(
      Type.Array(
        Type.Object({ startKey: Type.String(), endKey: Type.String(), status: Type.String() }),
      ),
    ),
  }),
});

const HistoryDays = Type.Object({
  assetNodes: Type.Array(AssetNode),
  pipelineOrError: Type.Object({
    __typename: Type.String(),
    partitionKeysOrError: Type.Optional(
      Type.Object({
        __typename: Type.String(),
        partitionKeys: Type.Optional(Type.Array(Type.String())),
      }),
    ),
  }),
});

const History = Type.Object({
  ...HistoryDays.properties,
  partitionSetOrError: Type.Object({
    __typename: Type.String(),
    backfills: Type.Optional(Type.Array(Backfill)),
  }),
});

const BeforeStart = Type.Object({
  ...HistoryDays.properties,
  partitionSetOrError: Type.Object({
    __typename: Type.String(),
    backfills: Type.Optional(Type.Array(Type.Pick(Backfill, ["id", "status"]))),
  }),
});

const One = Type.Object({ partitionBackfillOrError: Type.Union([Backfill, Refused]) });

const Unfinished = Type.Object({
  partitionBackfillOrError: Type.Object({
    __typename: Type.String(),
    unfinishedRuns: Type.Optional(Type.Array(Type.Object({ runId: Type.String() }))),
  }),
});

const Launched = Type.Object({
  launchPartitionBackfill: Type.Object({
    __typename: Type.String(),
    backfillId: Type.Optional(Type.String()),
    message: Nullable(Type.String()),
  }),
});

const Canceled = Type.Object({ cancelPartitionBackfill: Refused });

const Stopped = Type.Object({ terminateRuns: Refused });

type Backfill = Static<typeof Backfill>;
type AssetNode = Static<typeof AssetNode>;

const STATUSES: Readonly<Record<string, HistoryLoad["status"]>> = {
  REQUESTED: "running",
  CANCELING: "canceling",
  // Something failed, and Dagster is still stopping its other runs. It then becomes FAILED.
  FAILING: "canceling",
  CANCELED: "canceled",
  COMPLETED: "succeeded",
  COMPLETED_SUCCESS: "succeeded",
  COMPLETED_FAILED: "failed",
  FAILED: "failed",
};

/** Visit only the requested days in this run's range. A backfill can skip loaded days. */
function* daysOfRun(days: readonly string[], tags: Static<typeof Tags>) {
  const day = tagValue(tags, DAY_TAG);
  if (day !== undefined) {
    yield day;
    return;
  }
  const range = partitionRangeOf(tags);
  if (range === undefined) {
    return;
  }
  for (const at of placesIn(days, range.first, range.last)) {
    yield days[at] ?? "";
  }
}

/** Dagster lists runs newest first. Even a retry still in flight supersedes an older result. */
function dayCounts(days: readonly string[], runs: Backfill["runs"]) {
  const seen = new Set<string>();
  const counts = { loaded: 0, failed: 0, canceled: 0 };
  for (const { status, tags } of runs) {
    for (const day of daysOfRun(days, tags)) {
      if (seen.has(day)) {
        continue;
      }
      seen.add(day);
      if (status === "SUCCESS") {
        counts.loaded += 1;
      } else if (status === "FAILURE") {
        counts.failed += 1;
      } else if (status === "CANCELED") {
        counts.canceled += 1;
      }
    }
  }
  return counts;
}

/** Stopping a history load also stops its runs, so the connection must allow both. */
const isCancelable = ({ hasCancelPermission, runs }: Backfill): boolean =>
  hasCancelPermission && runs.every((run) => run.hasTerminatePermission);

function historyLoadOf(backfill: Backfill): HistoryLoad {
  const days = [...(backfill.partitionNames ?? [])].sort();
  const startedBy = tagValue(backfill.tags, STARTED_BY_TAG);
  return {
    id: backfill.id,
    // A status a newer Dagster adds reads as running until it ends.
    status: STATUSES[backfill.status] ?? "running",
    from: days[0] ?? "",
    to: days.at(-1) ?? "",
    days: backfill.numPartitions ?? days.length,
    ...dayCounts(days, backfill.runs),
    startedAt: instant(backfill.timestamp),
    ...(typeof backfill.endTimestamp === "number"
      ? { endedAt: instant(backfill.endTimestamp) }
      : {}),
    ...(startedBy === undefined ? {} : { startedBy }),
    ...(isCancelable(backfill) ? {} : { cancelable: false }),
  };
}

const isDaily = ({ partitionDefinition }: AssetNode): boolean =>
  partitionDefinition?.type === "TIME_WINDOW" && partitionDefinition.fmt === "%Y-%m-%d";

/** The days one table is loaded for. */
const loadedSpansOf = ({ assetPartitionStatuses }: AssetNode): LoadedSpans =>
  (assetPartitionStatuses.ranges ?? []).filter(({ status }) => status === "MATERIALIZED");

/**
 * The most days one run loads, as Dagster resolves the job's backfill policy: the least of its
 * tables'. A table with no policy loads one day a run, and one that loads every day in one run
 * has no most.
 */
function perRunOf(tables: readonly AssetNode[], days: number): number {
  const each = tables.map(({ backfillPolicy }) =>
    backfillPolicy === null ? 1 : (backfillPolicy.maxPartitionsPerRun ?? days),
  );
  return Math.max(1, Math.min(...each, days));
}

/** What Dipper knows of a load's past: its days and which are loaded. */
interface Past {
  /** The job's day keys, oldest first. Empty for a load with no days. */
  readonly keys: string[];
  readonly loaded: boolean[];
  /** The tables kept by day, which a history load loads. */
  readonly tables: AssetNode[];
  readonly perRun: number;
}

function historyVariables(job: Startable) {
  const { repositoryLocationName, repositoryName, jobName } = job.selector;
  return {
    pipeline: { repositoryLocationName, repositoryName, pipelineName: jobName },
    repository: { repositoryLocationName, repositoryName },
    set: `${jobName}_partition_set`,
    limit: NEWEST,
  };
}

/** The job's day keys. Only a job whose tables aren't kept by day has none. */
function keysOf(
  jobName: string,
  keys: Static<typeof HistoryDays>["pipelineOrError"]["partitionKeysOrError"],
): string[] {
  if (keys?.partitionKeys === undefined) {
    throw new CommandError(
      "upstream",
      `Dagster couldn't read the days of ${jobName} (${keys?.__typename ?? "no reply"}).`,
    );
  }
  return keys.partitionKeys;
}

/** The job's newest history loads. Only a job with no days has no partition set to keep them. */
function backfillsIn<T>(
  jobName: string,
  { __typename, backfills }: { readonly __typename: string; readonly backfills?: T[] },
): T[] {
  if (backfills === undefined && __typename !== "PartitionSetNotFoundError") {
    throw new CommandError(
      "upstream",
      `Dagster couldn't list the history loads of ${jobName} (${__typename}).`,
    );
  }
  return backfills ?? [];
}

function past(
  jobName: string,
  { assetNodes, pipelineOrError: found }: Static<typeof HistoryDays>,
): Past {
  if (found.__typename === "PipelineNotFoundError") {
    throw new CommandError("not_found", `There is no load named ${jobName}.`);
  }
  if (found.__typename !== "Pipeline") {
    throw new CommandError("upstream", `Dagster couldn't read ${jobName} (${found.__typename}).`);
  }
  const tables = assetNodes.filter(({ partitionDefinition }) => partitionDefinition !== null);
  const daily = tables.length > 0 && tables.every(isDaily);
  const keys = daily ? keysOf(jobName, found.partitionKeysOrError) : [];
  return {
    keys,
    loaded: loadedDays(keys, tables.map(loadedSpansOf)),
    tables,
    perRun: perRunOf(tables, keys.length),
  };
}

async function read(ask: Ask, job: Startable, signal: AbortSignal | undefined) {
  const result = await ask({ query: HISTORY, variables: historyVariables(job), signal }, History);
  const { jobName } = job.selector;
  const { keys, loaded, perRun } = past(jobName, result);
  const history: LoadHistory = {
    load: job.load.name,
    ...(keys.length > 0 ? { days: daysOf(keys, loaded, perRun) } : {}),
    historyLoads: backfillsIn(jobName, result.partitionSetOrError).map(historyLoadOf),
  };
  return history;
}

async function one(ask: Ask, id: string, signal: AbortSignal | undefined): Promise<HistoryLoad> {
  const { partitionBackfillOrError: found } = await ask(
    { query: ONE, variables: { id }, signal },
    One,
  );
  if ("id" in found) {
    return historyLoadOf(found);
  }
  if (found.__typename === "BackfillNotFoundError") {
    throw new CommandError("not_found", `There is no history load ${id}.`);
  }
  throw new CommandError(
    "upstream",
    `Dagster couldn't read history load ${id} (${found.__typename}).`,
  );
}

/** A history load Dagster has just taken, as it stands before its first run. */
function justStarted({
  id,
  days,
  startedBy,
}: {
  readonly id: string;
  readonly days: readonly string[];
  readonly startedBy: string | undefined;
}): HistoryLoad {
  return {
    ...{ id, status: "running", from: days[0] ?? "", to: days.at(-1) ?? "", days: days.length },
    ...{ loaded: 0, failed: 0, canceled: 0, startedAt: new Date().toISOString() },
    ...(startedBy === undefined ? {} : { startedBy }),
  };
}

/** What Dagster answered a launch with, as the new history load's id or why it started none. */
function launchedId(
  load: string,
  { launchPartitionBackfill: launched }: Static<typeof Launched>,
): string {
  if (launched.backfillId !== undefined) {
    return launched.backfillId;
  }
  if (launched.__typename === "UnauthorizedError") {
    throw new CommandError("forbidden", `Dagster did not allow loading the history of ${load}.`);
  }
  if (launched.__typename === "PartitionSetNotFoundError") {
    throw new CommandError("not_found", `Dagster has no days for ${load}.`);
  }
  throw new CommandError(
    "upstream",
    `Dagster didn't start the history of ${load} (${launched.__typename}).`,
  );
}

async function beforeStart(ask: Ask, job: Startable, signal: AbortSignal | undefined) {
  const result = await ask(
    { query: BEFORE_START, variables: historyVariables(job), signal },
    BeforeStart,
  );
  const { jobName } = job.selector;
  const busy = backfillsIn(jobName, result.partitionSetOrError)
    .map(({ id, status }) => ({ id, status: STATUSES[status] ?? "running" }))
    .find(historyGoing);
  return { ...past(jobName, result), busy };
}

async function plan(ask: Ask, job: Startable, signal: AbortSignal | undefined) {
  const { keys, loaded, perRun, busy } = await beforeStart(ask, job, signal);
  return {
    ...(keys.length > 0 ? { days: daysOf(keys, loaded, perRun) } : {}),
    ...(busy === undefined ? {} : { blockedBy: busy.id }),
  };
}

/** A backfill has one asset selection for all its days. Connector loads can read a
 * subset, so leave out a table only when it already has every chosen day. */
function tablesFor(
  job: Startable,
  tables: AssetNode[],
  days: string[],
  reload: boolean,
): AssetNode[] {
  if (reload || job.load.jobRole !== "load" || tables.length < 2) {
    return tables;
  }
  return tables.filter((table) => !loadedDays(days, [loadedSpansOf(table)]).every(Boolean));
}

async function start(
  ask: Ask,
  job: Startable,
  { load, from, to, reload, tags }: HistoryStart,
  signal: AbortSignal | undefined,
): Promise<HistoryStarted> {
  const { keys, loaded, tables, perRun, busy } = await beforeStart(ask, job, signal);
  if (keys.length === 0) {
    throw new CommandError(
      "invalid_input",
      `${load} has no past days to load: it reads its source whole each run, so load.start brings it up to date.`,
    );
  }
  if (busy !== undefined) {
    throw new CommandError(
      "conflict",
      `History load ${busy.id} of ${load} is still ${busy.status}. Wait for it to end, or stop it with load.history.cancel.`,
    );
  }
  const { places, alreadyLoaded } = chosenDays(keys, loaded, { load, from, to, reload });
  if (places.length === 0) {
    return { alreadyLoaded, runs: 0 };
  }
  const days = places.map((at) => keys[at] ?? "");
  const [first, last] = [days[0] ?? "", days.at(-1) ?? ""];
  const { repositoryLocationName, repositoryName, jobName } = job.selector;
  const params = {
    selector: {
      partitionSetName: `${jobName}_partition_set`,
      repositorySelector: { repositoryLocationName, repositoryName },
    },
    partitionNames: days,
    assetSelection: tablesFor(job, tables, days, reload).map(({ assetKey }) => ({
      path: assetKey.path,
    })),
    tags: tagList(tags),
    title: `History of ${loadTitle(load)}`,
    description: `${String(days.length)} days from ${first} to ${last}.`,
  };
  const launched = await ask({ query: LAUNCH, variables: { params }, signal }, Launched);
  const id = launchedId(load, launched);
  // It runs whether or not it can be read back, so never answer as if it hadn't started.
  const historyLoad = await one(ask, id, signal).catch(
    ifRefused(justStarted({ id, days, startedBy: tags[STARTED_BY_TAG] }), "upstream"),
  );
  return { historyLoad, alreadyLoaded, runs: runsFor(places, perRun) };
}

async function cancel(ask: Ask, id: string, signal: AbortSignal | undefined) {
  const before = await one(ask, id, signal);
  if (!historyGoing(before)) {
    throw new CommandError(
      "conflict",
      `History load ${id} has already ended (${before.status}), so there is nothing to stop.`,
    );
  }
  mustCancelHistory(before);
  const { cancelPartitionBackfill: canceled } = await ask(
    { query: CANCEL, variables: { id }, signal },
    Canceled,
  );
  if (canceled.__typename === "UnauthorizedError") {
    throw new CommandError("forbidden", `Dagster did not allow stopping history load ${id}.`);
  }
  if (canceled.__typename !== "CancelBackfillSuccess") {
    throw new CommandError(
      "upstream",
      `Dagster didn't stop history load ${id} (${canceled.__typename}).`,
    );
  }
  // Canceling only stops new runs. Those already queued or running are stopped one by one.
  const { partitionBackfillOrError: unfinished } = await ask(
    { query: UNFINISHED, variables: { id }, signal },
    Unfinished,
  );
  if (unfinished.unfinishedRuns === undefined) {
    throw new CommandError(
      "upstream",
      `History load ${id} starts no more runs, but Dagster couldn't list those queued or running to stop them (${unfinished.__typename}).`,
    );
  }
  const ids = unfinished.unfinishedRuns.map(({ runId }) => runId);
  if (ids.length > 0) {
    // Dagster refuses to stop a run its launcher hasn't picked up yet. That refusal is left be.
    const { terminateRuns } = await ask({ query: STOP, variables: { ids }, signal }, Stopped);
    if (terminateRuns.__typename === "UnauthorizedError") {
      throw new CommandError(
        "forbidden",
        `History load ${id} starts no more runs, but Dagster did not allow stopping those queued or running.`,
      );
    }
    if (terminateRuns.__typename !== "TerminateRunsResult") {
      throw new CommandError(
        "upstream",
        `Dagster didn't stop the runs of history load ${id} (${terminateRuns.__typename}).`,
      );
    }
  }
  return one(ask, id, signal);
}

/** Each start waits for earlier starts of the same load on the same Dagster in this process. */
const starts = new Map<string, Promise<undefined>>();

async function startInTurn(
  key: string,
  work: () => Promise<HistoryStarted>,
): Promise<HistoryStarted> {
  const previous = starts.get(key);
  const done = Promise.withResolvers<undefined>();
  starts.set(key, done.promise);
  try {
    await previous;
    return await work();
  } finally {
    done.resolve(undefined);
    if (starts.get(key) === done.promise) {
      starts.delete(key);
    }
  }
}

/** A load's history loads, asked through `ask`. `find` reads the load's job, or refuses. */
export function historiesThrough(
  url: string,
  ask: Ask,
  find: (load: string, signal: AbortSignal | undefined) => Promise<Startable>,
): LoadHistories {
  return {
    plan: async (load, signal) => plan(ask, await find(load, signal), signal),
    read: async (load, signal) => read(ask, await find(load, signal), signal),
    get: async (id, signal) => one(ask, id, signal),
    start: async (asked, signal) =>
      startInTurn(JSON.stringify([url, asked.load]), async () =>
        start(ask, await find(asked.load, signal), asked, signal),
      ),
    cancel: async (id, signal) => cancel(ask, id, signal),
  };
}
