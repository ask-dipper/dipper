// How many questions Dipper asks Dagster to list its loads and its queue. Dagster looks runs up once
// for each job or schedule that asks for them, so a list that asks per job slows with every load.
import { afterEach, beforeEach, expect, it } from "bun:test";
import { dagsterPorts } from "./client.ts";
import { startFakeDagster, type FakeDagster } from "./fake.ts";

let fake: FakeDagster;
beforeEach(async () => {
  fake = await startFakeDagster();
});
afterEach(() => {
  fake.close();
});

const JOBS = ["orders_load", "refunds_load", "customers_load"];
const AT = Date.UTC(2026, 10, 18, 12) / 1000;

const run = (id: string, jobName: string, schedule?: string, took = 60) => ({
  runId: id,
  status: "SUCCESS",
  jobName,
  creationTime: AT,
  startTime: AT,
  endTime: AT + took,
  hasTerminatePermission: true,
  tags: schedule === undefined ? [] : [{ key: "dagster/schedule_name", value: schedule }],
});

const scheduleFor = (pipelineName: string) => ({
  name: `${pipelineName}_daily`,
  pipelineName,
  cronSchedule: "0 6 * * *",
  executionTimezone: "UTC",
  tags: [],
  scheduleState: {
    id: `${pipelineName}-state`,
    status: "RUNNING",
    hasStartPermission: true,
    hasStopPermission: true,
  },
  futureTicks: { results: [{ timestamp: AT + 86_400 }] },
});

const repository = {
  name: "__repository__",
  location: { name: "ingestion" },
  partitionSets: [],
  pipelines: [...JOBS, "not_startable"].map((name) => ({
    name,
    tags: name === "not_startable" ? [] : [{ key: "analytics/startable", value: "true" }],
    sensors: [],
    solidHandles: [],
  })),
  schedules: [...JOBS, "not_startable"].map(scheduleFor),
};

const runs = (...results: readonly unknown[]) => ({ __typename: "Runs", results });

/** Answers each question by the name Dipper gives it, and notes the filters of the lookups. */
function answer(answers: Readonly<Record<string, unknown>>, found: (filter: unknown) => unknown) {
  const filters: unknown[] = [];
  fake.replyTo = (query, variables) => {
    const name = /^query (\w+)/u.exec(query)?.[1] ?? "";
    if (name !== "RunsOfEach") {
      return { body: { data: answers[name] } };
    }
    const asked = Object.entries(variables ?? {}).filter(([key]) => key !== "limit");
    filters.push(...asked.map(([, filter]: [string, unknown]) => filter));
    return {
      body: { data: Object.fromEntries(asked.map(([key, filter]) => [key, found(filter)])) },
    };
  };
  return filters;
}

const listed = { repositoriesOrError: { __typename: "RepositoryConnection", nodes: [repository] } };

it("lists loads from the newest runs, and looks up only what they leave out", async () => {
  const window = [
    run("new", "orders_load", "orders_load_daily", 30),
    run("by-hand", "refunds_load"),
    run("old", "orders_load", "orders_load_daily", 90),
  ];
  const filters = answer({ Loads: listed, Window: { runsOrError: runs(...window) } }, (filter) =>
    JSON.stringify(filter).includes("refunds_load_daily") ? runs(run("weekly", "")) : runs(),
  );
  const loads = await dagsterPorts(fake.url).loads.list();
  const byName = Object.fromEntries(loads.map((load) => [load.name, load]));
  expect(byName["orders_load"]).toMatchObject({
    lastRun: { id: "new" },
    usualSeconds: 60,
    schedules: [{ name: "orders_load_daily", lastRun: { id: "new" }, usualSeconds: 60 }],
  });
  expect(byName["refunds_load"]).toMatchObject({
    lastRun: { id: "by-hand" },
    schedules: [{ lastRun: { id: "weekly" } }],
  });
  expect(byName["customers_load"]).not.toHaveProperty("lastRun");
  expect(byName["not_startable"]).toBeUndefined();
  const ofSchedule = (job: string) => ({
    pipelineName: job,
    tags: [{ key: "dagster/schedule_name", value: `${job}_daily` }],
  });
  expect(filters).toHaveLength(3);
  expect(filters).toContainEqual({ pipelineName: "customers_load" });
  expect(filters).toContainEqual(ofSchedule("customers_load"));
  expect(filters).toContainEqual(ofSchedule("refunds_load"));
  expect(fake.received).toHaveLength(3);
});

it("asks nothing more when the newest runs cover every load", async () => {
  const window = JOBS.map((job) => run(job, job, `${job}_daily`));
  answer({ Loads: listed, Window: { runsOrError: runs(...window) } }, () => runs());
  const loads = await dagsterPorts(fake.url).loads.list();
  expect(new Set(loads.map(({ lastRun }) => lastRun?.id))).toEqual(new Set(JOBS));
  expect(fake.received).toHaveLength(2);
});

it("looks a load up once, until a run it hasn't seen could be left out", async () => {
  const windows = [
    [run("one", "orders_load")],
    [run("two", "orders_load"), run("one", "orders_load")],
    [run("nine", "orders_load"), run("eight", "orders_load")],
  ];
  const answers = { Loads: listed, Window: {} };
  const ended = new Map([["customers_load", { ...run("slow", ""), endTime: null }]]);
  const filters = answer(answers, (filter) => {
    const [, job = ""] = /"pipelineName":"(\w+)"/u.exec(JSON.stringify(filter)) ?? [];
    const last = JSON.stringify(filter).includes("tags") ? undefined : ended.get(job);
    return last === undefined ? runs() : runs(last);
  });
  const { loads } = dagsterPorts(fake.url);
  const lookups: number[] = [];
  for (const window of windows) {
    answers.Window = { runsOrError: runs(...window) };
    filters.length = 0;
    await loads.list();
    lookups.push(filters.length);
  }
  // Two jobs and three schedules at first. Then only the job whose last run had not ended. Then all
  // five again, since nothing says how many runs came between "two" and "eight".
  expect(lookups).toEqual([5, 1, 5]);
});

it("says how long each run in the queue takes with one question for all their jobs", async () => {
  const flight = JOBS.map((job) => ({ ...run(job, job), status: "STARTED", endTime: null }));
  const filters = answer(
    { Flight: { flight: runs(...flight), instance: { runQueueConfig: null } } },
    () => runs(run("done", "", undefined, 45)),
  );
  const { runs: queue } = await dagsterPorts(fake.url).runs.active();
  expect(queue.map(({ usualSeconds }) => usualSeconds)).toEqual([45, 45, 45]);
  expect(filters).toEqual(JOBS.map((pipelineName) => ({ pipelineName, statuses: ["SUCCESS"] })));
  expect(fake.received).toHaveLength(2);
});
