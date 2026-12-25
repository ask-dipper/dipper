// A small Dagster on this machine for tests, with one refresh job that a customer's own scheduler
// owns (docs/dagster-conventions.md#a-start-only-connection). It starts the job and reports its
// runs, and it refuses to switch the schedule or cancel a run, as Dagster does without permission.
import { startFakeDagster } from "./fake.ts";

/** The one job it has, and the schedule that starts it. */
export const REFRESH = {
  job: "reporting_refresh",
  schedule: "reporting_refresh_schedule",
} as const;

export interface StartOnlyDagster {
  /** The webserver's address, as DIPPER_DAGSTER_URL names it. */
  readonly url: string;
  /** The mutations that reached it, by the name Dipper gives each, in order. */
  readonly mutations: string[];
  /** Ends every run it started, as a success. */
  finish(): void;
  close(): void;
}

export interface StartOnlyOptions {
  /**
   * What it says of its permissions: that it has none past a start, or, with `true`, that it has
   * them all. It refuses the changes either way.
   */
  readonly claimsAll?: boolean;
}

interface FakeRun {
  readonly runId: string;
  status: "STARTED" | "SUCCESS";
  endTime: number | null;
}

/** Every instant it reports, in seconds: the morning these tests run on. */
const STARTED_AT = Date.UTC(2026, 10, 18, 13, 55) / 1000;

const REFUSED = { __typename: "UnauthorizedError" };

/** The name Dipper gives a request, such as Flight, and whether it changes anything. */
function operationOf(query: string): { readonly name: string; readonly changes: boolean } {
  const found = /^(query|mutation) (\w+)/u.exec(query);
  return { name: found?.[2] ?? "", changes: found?.[1] === "mutation" };
}

const summaryOf = ({ runId, status, endTime }: FakeRun) => ({
  runId,
  status,
  startTime: STARTED_AT,
  endTime,
});

const listedOf = (run: FakeRun, allowed: boolean) => ({
  ...summaryOf(run),
  jobName: REFRESH.job,
  creationTime: STARTED_AT,
  hasTerminatePermission: allowed,
  tags: [],
});

const scheduleOf = (allowed: boolean) => ({
  name: REFRESH.schedule,
  pipelineName: REFRESH.job,
  cronSchedule: "0 6 * * *",
  executionTimezone: "America/New_York",
  tags: [],
  scheduleState: {
    id: "schedule-state",
    status: "RUNNING",
    hasStartPermission: allowed,
    hasStopPermission: allowed,
    runs: [],
  },
  futureTicks: { results: [{ timestamp: STARTED_AT + 86_400 }] },
});

const jobOf = (runs: readonly FakeRun[], allowed: boolean) => ({
  __typename: "Pipeline",
  name: REFRESH.job,
  description: "Refresh the reporting tables.",
  tags: [{ key: "analytics/startable", value: "true" }],
  runs: runs.map(summaryOf),
  sensors: [],
  schedules: [scheduleOf(allowed)],
  solidHandles: [],
});

function repositoriesOf(job: ReturnType<typeof jobOf>) {
  const repository = {
    name: "__repository__",
    location: { name: "customer" },
    partitionSets: [],
    pipelines: [job],
    schedules: job.schedules,
  };
  return { repositoriesOrError: { __typename: "RepositoryConnection", nodes: [repository] } };
}

function runById(runs: readonly FakeRun[], id: unknown, allowed: boolean) {
  const run = runs.find(({ runId }) => runId === id);
  const eventConnection = { cursor: "end", hasMore: false, events: [] };
  return {
    runOrError:
      run === undefined
        ? { __typename: "RunNotFoundError" }
        : { __typename: "Run", ...listedOf(run, allowed), eventConnection },
  };
}

function launch(runs: FakeRun[]) {
  const run: FakeRun = {
    runId: `00000000-0000-4000-8000-${String(runs.length + 1).padStart(12, "0")}`,
    status: "STARTED",
    endTime: null,
  };
  runs.unshift(run);
  return { launchRun: { __typename: "LaunchRunSuccess", run: summaryOf(run) } };
}

const listOf = (runs: readonly FakeRun[], allowed: boolean) => ({
  __typename: "Runs",
  results: runs.map((run) => listedOf(run, allowed)),
});

type Variables = Readonly<Record<string, unknown>>;

/** No runs for each lookup asked for at once: the lists above have them all. */
const noneOfEach = (variables: Variables) =>
  Object.fromEntries(Object.keys(variables).map((name) => [name, listOf([], true)]));

type Answers = Readonly<Record<string, (variables: Variables) => unknown>>;

/** What it answers each request with, by the name Dipper gives the request. */
function answersFor(runs: FakeRun[], allowed: boolean): Answers {
  const repositories = () => repositoriesOf(jobOf(runs, allowed));
  const running = () => runs.filter(({ status }) => status === "STARTED");
  return {
    Loads: repositories,
    Names: repositories,
    Job: () => ({ pipelineOrError: jobOf(runs, allowed) }),
    Start: () => launch(runs),
    On: () => ({ switched: REFUSED }),
    Off: () => ({ switched: REFUSED }),
    Cancel: () => ({ terminateRun: REFUSED }),
    Flight: () => ({ flight: listOf(running(), allowed), instance: { runQueueConfig: null } }),
    RunsOfEach: noneOfEach,
    Window: () => ({ runsOrError: listOf(runs, allowed) }),
    Run: ({ id }) => runById(runs, id, allowed),
    RunStatus: ({ id }) => runById(runs, id, allowed),
  };
}

const asVariables = (variables: unknown): Variables =>
  typeof variables === "object" && variables !== null ? { ...variables } : {};

export async function startOnlyDagster({
  claimsAll = false,
}: StartOnlyOptions = {}): Promise<StartOnlyDagster> {
  const fake = await startFakeDagster();
  const mutations: string[] = [];
  const runs: FakeRun[] = [];
  const answers = answersFor(runs, claimsAll);
  fake.replyTo = (query, variables) => {
    const { name, changes } = operationOf(query);
    if (changes) {
      mutations.push(name);
    }
    const answer = answers[name];
    return answer === undefined ? undefined : { body: { data: answer(asVariables(variables)) } };
  };
  return {
    url: fake.url,
    mutations,
    finish: () => {
      for (const run of runs) {
        run.status = "SUCCESS";
        run.endTime = STARTED_AT + 60;
      }
    },
    close: () => {
      fake.close();
    },
  };
}
