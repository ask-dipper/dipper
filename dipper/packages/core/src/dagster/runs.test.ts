// What Dipper says of Dagster's runs: why a queued one waits, and the end of a long run's log.
import { afterEach, beforeEach, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { dagsterPorts } from "./client.ts";
import { startFakeDagster, type FakeDagster } from "./fake.ts";

let fake: FakeDagster;
beforeEach(async () => {
  fake = await startFakeDagster();
});
afterEach(() => {
  fake.close();
});

const queued = (runId: string, creationTime: number) => ({
  ...{ runId, creationTime, status: "QUEUED", jobName: "orders_load", startTime: null },
  ...{ endTime: null, hasTerminatePermission: true },
  tags: [{ key: "source", value: "shop" }],
});

/** Answers with two queued runs under these limits. The job's last run took a minute. */
function queueUnder(maxConcurrentRuns: number, tagConcurrencyLimitsYaml: string | null) {
  const took = { runId: "before", status: "SUCCESS", startTime: 0, endTime: 60 };
  fake.replyTo = (query) => ({
    body: {
      data: query.startsWith("query Flight")
        ? {
            flight: { __typename: "Runs", results: [queued("second", 2), queued("first", 1)] },
            instance: { runQueueConfig: { maxConcurrentRuns, tagConcurrencyLimitsYaml } },
          }
        : { f0: { __typename: "Runs", results: [took] } },
    },
  });
}

it.each([
  ["no run", 0, null, "No runs start here for now: the limit on runs at once is 0."],
  [
    "no run of its kind",
    -1,
    "- { key: source, value: shop, limit: 0 }",
    "Runs like this one don't start for now: their limit is 0.",
  ],
])("says a run can't start where Dagster lets in %s", async (_which, most, tags, why) => {
  queueUnder(most, tags);
  const { runs } = await dagsterPorts(fake.url).runs.active();
  expect(runs.map(({ id, waiting }) => [id, waiting?.place, waiting?.why])).toEqual([
    ["first", 1, why],
    ["second", 2, why],
  ]);
  expect(runs.filter(({ waiting }) => waiting?.startsInSeconds !== undefined)).toEqual([]);
});

it("holds no run back where Dagster sets no limit", async () => {
  queueUnder(-1, null);
  const { runs, atOnce } = await dagsterPorts(fake.url).runs.active();
  expect(runs.filter(({ waiting }) => waiting !== undefined)).toEqual([]);
  expect(atOnce).toBeUndefined();
});

/** Answers with a log of this many pages, one line each. */
function logOf(pages: number) {
  fake.replyTo = (_query, variables) => {
    const after = Number(Reflect.get(Object(variables), "after") ?? 0);
    const line = { __typename: "LogMessageEvent", message: `line ${String(after + 1)}` };
    const page = { cursor: String(after + 1), hasMore: after + 1 < pages };
    return {
      body: {
        data: {
          logsForRun: {
            ...{ __typename: "EventConnection", ...page },
            events: [{ ...line, timestamp: "0", level: "INFO", stepKey: null }],
          },
        },
      },
    };
  };
}

it("gives the last lines of a long log", async () => {
  logOf(30);
  const log = await dagsterPorts(fake.url).runs.logs("one", 2);
  expect(log?.events.map(({ message }) => message)).toEqual(["line 29", "line 30"]);
  expect(log?.earlier).toBe(true);
});

it("never gives lines from the middle of a log as its last", async () => {
  logOf(1000);
  expect(await rejectionOf(dagsterPorts(fake.url).runs.logs("one", 2))).toMatchObject({
    code: "upstream",
    message: "The run's log is too long for Dipper to reach its latest lines.",
  });
});
