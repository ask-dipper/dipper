// What `dipper host doctor` asks a client's Dagster: whether it can start jobs, and which failed.
import type { dagsterAsk } from "@dipper/core";
import Type from "typebox";
import { ok, problem, unsure, type Finding } from "./finding.ts";

type Ask = ReturnType<typeof dagsterAsk>;

/**
 * Dipper Connectors' job that reads and writes no business data. Every release has one in each code
 * location, and it starts in a container of its own, as every load and build does.
 */
const TEST_JOB = "scaffold_check";
/** How long a test job may take. Dagster itself gives up on starting one after 2 minutes. */
const TEST_MS = 180_000;
/** How long Dagster may take to load its jobs, which it does after it says it is healthy. */
const LOAD_MS = 60_000;
/** A failure older than this is no longer news. */
const RECENT_SECONDS = 7 * 24 * 60 * 60;

const STATUS = `query Doctor {
  instance { daemonHealth { allDaemonStatuses { daemonType healthy required } } }
  workspaceOrError {
    ... on Workspace { locationEntries { name locationOrLoadError { __typename } } }
  }
  repositoriesOrError {
    ... on RepositoryConnection { nodes { name location { name } pipelines { name } } }
  }
  runsOrError(limit: 500) {
    ... on Runs { results { jobName status updateTime } }
  }
}`;
const Status = Type.Object({
  instance: Type.Object({
    daemonHealth: Type.Object({
      allDaemonStatuses: Type.Array(
        Type.Object({
          daemonType: Type.String(),
          healthy: Type.Union([Type.Boolean(), Type.Null()]),
          required: Type.Boolean(),
        }),
      ),
    }),
  }),
  workspaceOrError: Type.Object({
    locationEntries: Type.Array(
      Type.Object({
        name: Type.String(),
        locationOrLoadError: Type.Union([Type.Object({ __typename: Type.String() }), Type.Null()]),
      }),
    ),
  }),
  repositoriesOrError: Type.Object({
    nodes: Type.Array(
      Type.Object({
        name: Type.String(),
        location: Type.Object({ name: Type.String() }),
        pipelines: Type.Array(Type.Object({ name: Type.String() })),
      }),
    ),
  }),
  runsOrError: Type.Object({
    results: Type.Array(
      Type.Object({
        jobName: Type.String(),
        status: Type.String(),
        updateTime: Type.Union([Type.Number(), Type.Null()]),
      }),
    ),
  }),
});
type Status = Type.Static<typeof Status>;

const LAUNCH = `mutation Doctor($params: ExecutionParams!) {
  launchRun(executionParams: $params) {
    __typename
    ... on LaunchRunSuccess { run { runId } }
  }
}`;
const Launched = Type.Object({
  launchRun: Type.Object({
    __typename: Type.String(),
    run: Type.Optional(Type.Object({ runId: Type.String() })),
  }),
});

const RUN = `query DoctorRun($id: ID!) { runOrError(runId: $id) { ... on Run { status } } }`;
const Run = Type.Object({ runOrError: Type.Object({ status: Type.String() }) });

const FINISHED = new Set(["SUCCESS", "FAILURE", "CANCELED"]);

/** What the checks need of the clock, so a test needn't wait. */
export interface Clock {
  readonly now: () => number;
  readonly sleep: (ms: number) => Promise<void>;
}

/** Reads Dagster's state once it has loaded, or given up loading, every code location. */
async function loaded(ask: Ask, { now, sleep }: Clock): Promise<Status> {
  const end = now() + LOAD_MS;
  for (;;) {
    const status = await ask({ query: STATUS, signal: undefined }, Status);
    const { locationEntries } = status.workspaceOrError;
    const waiting =
      locationEntries.length === 0 ||
      locationEntries.some(({ locationOrLoadError }) => locationOrLoadError === null);
    if (!waiting || now() >= end) {
      return status;
    }
    await sleep(1000);
  }
}

/** Waits for a run to finish, and gives the last status it had. */
async function finished(ask: Ask, id: string, { now, sleep }: Clock): Promise<string> {
  const end = now() + TEST_MS;
  for (;;) {
    const { runOrError } = await ask({ query: RUN, variables: { id }, signal: undefined }, Run);
    if (FINISHED.has(runOrError.status) || now() >= end) {
      return runOrError.status;
    }
    await sleep(1000);
  }
}

/** Starts the test job in one code location, and says how it went. */
async function testJob(
  ask: Ask,
  { name, location }: Status["repositoriesOrError"]["nodes"][number],
  clock: Clock,
): Promise<Finding> {
  const selector = {
    repositoryName: name,
    repositoryLocationName: location.name,
    pipelineName: TEST_JOB,
  };
  const variables = { params: { selector, runConfigData: {}, mode: "default" } };
  const { launchRun } = await ask({ query: LAUNCH, variables, signal: undefined }, Launched);
  if (launchRun.run === undefined) {
    return problem(`Dagster refused a test job in ${location.name}: ${launchRun.__typename}.`);
  }
  const { runId } = launchRun.run;
  const status = await finished(ask, runId, clock);
  if (status === "SUCCESS") {
    return ok(`Jobs in ${location.name} can start.`);
  }
  // A queue behind other work says nothing about whether the job could start.
  if (status === "QUEUED") {
    return unsure(`The test job in ${location.name} is still waiting behind other jobs.`);
  }
  return problem(
    `Jobs in ${location.name} can't run: the test job ended as ${status}. Its log in Dagster is run ${runId}. If the log says permission denied, Dagster can't use Docker: check DOCKER_SOCKET_GID in connectors.env.`,
  );
}

/** Jobs whose newest finished run failed this week. Runs come newest first. */
function failedJobs({ runsOrError }: Status, now: number): Finding {
  const latest = new Map<string, { status: string; updateTime: number | null }>();
  for (const run of runsOrError.results) {
    if (run.jobName !== TEST_JOB && FINISHED.has(run.status) && !latest.has(run.jobName)) {
      latest.set(run.jobName, run);
    }
  }
  const since = now / 1000 - RECENT_SECONDS;
  const failed = [...latest]
    .filter(([, { status, updateTime }]) => status === "FAILURE" && (updateTime ?? since) >= since)
    .map(([job]) => job);
  return failed.length === 0
    ? ok("No job's last run failed.")
    : problem(
        `The last run failed for: ${failed.join(", ")}. Ask Dipper why, then start it again.`,
      );
}

function daemons({ instance }: Status): Finding {
  const down = instance.daemonHealth.allDaemonStatuses
    .filter(({ required, healthy }) => required && healthy !== true)
    .map(({ daemonType }) => daemonType);
  return down.length === 0
    ? ok("Dagster's schedules and queue are running.")
    : problem(`Dagster's background work has stopped: ${down.join(", ")}.`);
}

function locations({ workspaceOrError }: Status): readonly Finding[] {
  return workspaceOrError.locationEntries
    .filter(({ locationOrLoadError }) => locationOrLoadError?.__typename !== "RepositoryLocation")
    .map(({ name }) => problem(`Dagster can't load ${name}'s jobs. Its container's log says why.`));
}

/** Starts the test job in every code location at once. */
async function testJobs(ask: Ask, status: Status, clock: Clock): Promise<readonly Finding[]> {
  const nodes = status.repositoriesOrError.nodes.filter(({ pipelines }) =>
    pipelines.some(({ name }) => name === TEST_JOB),
  );
  return nodes.length === 0
    ? [problem(`Dagster has no ${TEST_JOB} job, so nothing shows whether jobs can start.`)]
    : Promise.all(nodes.map(async (node) => testJob(ask, node, clock)));
}

/** Whether jobs can start now, which is all a restart needs to know. */
export async function jobsStart(ask: Ask, clock: Clock): Promise<readonly Finding[]> {
  const status = await loaded(ask, clock);
  return [...locations(status), ...(await testJobs(ask, status, clock))];
}

/** Everything the doctor asks Dagster. */
export async function dagsterFindings(ask: Ask, clock: Clock): Promise<readonly Finding[]> {
  const status = await loaded(ask, clock);
  return [
    daemons(status),
    ...locations(status),
    ...(await testJobs(ask, status, clock)),
    failedJobs(status, clock.now()),
  ];
}
