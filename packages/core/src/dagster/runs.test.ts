// Dagster's runs against a fake Dagster that answers with replies recorded from a real one
// (Dagster 1.13.28, a queue that runs one run at a time, as Pipelines sets it): a history week
// running, with a pipe's check and a low-priority load queued behind it.
import { afterEach, beforeEach, describe, expect, it, setSystemTime } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { dagsterChecks, dagsterDrops, dagsterRuns } from "./client.ts";
import { startFakeDagster, type FakeDagster } from "./fake.ts";
import cancelEnded from "./fixtures/runs-cancel-ended.json" with { type: "json" };
import cancelMissing from "./fixtures/runs-cancel-missing.json" with { type: "json" };
import canceled from "./fixtures/runs-canceled.json" with { type: "json" };
import flight from "./fixtures/runs-flight.json" with { type: "json" };
import runFailedLoader from "./fixtures/runs-run-failed-loader.json" with { type: "json" };
import runFailedReported from "./fixtures/runs-run-failed-reported.json" with { type: "json" };
import runFailed from "./fixtures/runs-run-failed.json" with { type: "json" };
import runReported from "./fixtures/runs-run-reported.json" with { type: "json" };
import runMissing from "./fixtures/runs-run-missing.json" with { type: "json" };
import runQueued from "./fixtures/runs-run-queued.json" with { type: "json" };
import window from "./fixtures/runs-window.json" with { type: "json" };

let dagster: FakeDagster;

/** Serve the latest success for the job in the request from a newest-first history. */
function successesFrom(
  history: typeof flight.data.succeeded.results,
): NonNullable<FakeDagster["replyTo"]> {
  return (query, variables) => {
    if (!query.includes("query Usual")) {
      return undefined;
    }
    const job =
      typeof variables === "object" && variables !== null && "job" in variables
        ? variables.job
        : undefined;
    const last = history.find((run) => run.jobName === job);
    return {
      body: {
        data: { succeeded: { __typename: "Runs", results: last === undefined ? [] : [last] } },
      },
    };
  };
}

beforeEach(async () => {
  dagster = await startFakeDagster();
  dagster.replyTo = successesFrom(flight.data.succeeded.results);
  // Four seconds after the history week started, as when the replies were recorded.
  setSystemTime(new Date("2026-11-22T02:30:34.433Z"));
});

afterEach(() => {
  setSystemTime();
  dagster.close();
});

const HISTORY = "9baeb52f-dbd7-4563-8e7c-667ba3c230b7";
const CHECK = "6b8f9e65-3fee-4908-ac1c-8581b9593647";
const BROKEN = "2328d674-7bab-4576-a371-f1cd2a2720a9";

describe("active", () => {
  it("lists the running run, then the queue in Dagster's order, with its limit", async () => {
    dagster.replies.push({ body: flight });
    const { runs, atOnce } = await dagsterRuns(dagster.url).active();
    expect(atOnce).toBe(1);
    // The check is newer than the load, and goes first: the load's priority is -5.
    expect(runs.map((run) => [run.id, run.job, run.status])).toEqual([
      [HISTORY, "shopify_orders_history", "running"],
      [CHECK, "source_check", "queued"],
      [BROKEN, "broken_load", "queued"],
    ]);
    expect(dagster.received[0]?.query).toContain("QUEUED, NOT_STARTED, STARTING, STARTED");
  });

  it("says why the check waits: behind a backfill's week, for about as long as it has left", async () => {
    dagster.replies.push({ body: flight });
    const { runs } = await dagsterRuns(dagster.url).active();
    expect(runs[1]).toEqual({
      id: CHECK,
      job: "source_check",
      status: "queued",
      about: "check of pipe swagger_petstore_test",
      startedBy: "isaac@example.com",
      queuedAt: "2026-11-22T02:30:33.244Z",
      waiting: {
        place: 1,
        why: "Only one run goes at a time here, and 1 run is ahead of it.",
        behind: [
          {
            id: HISTORY,
            job: "shopify_orders_history",
            status: "running",
            about: "partition 2026-11-02, part of a backfill",
            partition: "2026-11-02",
            backfill: true,
            // Its last run took 26 seconds, and this one has run for 4.
            remainingSeconds: 22,
          },
        ],
        startsInSeconds: 22,
      },
    });
  });

  it("includes an older running job behind 200 newer queued runs", async () => {
    const queued = Array.from({ length: 200 }, (_, index) => ({
      runId: String(index),
      jobName: "refresh",
      status: "QUEUED",
      creationTime: 200 - index,
      tags: [],
    }));
    const running = {
      runId: "old",
      jobName: "nightly",
      status: "STARTED",
      creationTime: 0,
      tags: [],
    };
    const page = (results: typeof queued) => ({
      body: {
        data: {
          flight: { __typename: "Runs", results },
          instance: flight.data.instance,
        },
      },
    });
    dagster.replies.push(page(queued), page([running]));
    const { runs } = await dagsterRuns(dagster.url).active();
    expect(runs).toHaveLength(201);
    expect(runs[0]).toMatchObject({ id: "old", status: "running" });
    expect(runs[1]?.waiting?.behind).toMatchObject([{ id: "old" }]);
    expect(runs.at(-1)?.waiting?.place).toBe(200);
    expect(dagster.received[1]?.variables).toMatchObject({ cursor: "199" });
    expect(dagster.received[1]?.query).toContain("cursor: $cursor");
    expect(dagster.received.slice(2).map(({ variables }) => variables)).toEqual([
      { job: "refresh" },
      { job: "nightly" },
    ]);
  });

  it("fails when Dagster sends something else", async () => {
    dagster.replies.push({ body: { data: {} } });
    expect((await rejectionOf(dagsterRuns(dagster.url).active())).message).toMatch(
      "Dagster sent a reply Dipper can't read.",
    );
  });
});

describe("get", () => {
  it("reads a queued run by its id", async () => {
    dagster.replies.push({ body: runQueued });
    expect(await dagsterRuns(dagster.url).get(CHECK)).toEqual({
      id: CHECK,
      status: "queued",
      job: "source_check",
      about: "check of pipe swagger_petstore_test",
      startedBy: "isaac@example.com",
      queuedAt: "2026-11-22T02:30:33.244Z",
    });
    expect(dagster.received[0]?.variables).toEqual({ id: CHECK });
  });

  it("estimates a job whose last success predates 201 successes of another job", async () => {
    const successes = [
      ...Array.from({ length: 201 }, () => ({ jobName: "refresh", startTime: 100, endTime: 102 })),
      { jobName: "source_check", startTime: 1, endTime: 43 },
    ];
    dagster.replies.push({ body: runQueued });
    dagster.replyTo = successesFrom(successes);
    expect((await dagsterRuns(dagster.url).get(CHECK))?.usualSeconds).toBe(42);
    expect(dagster.received[1]?.variables).toEqual({ job: "source_check" });
    expect(dagster.received[1]?.query).toMatch(/pipelineName: \$job/);
    expect(dagster.received[1]?.query).toContain("limit: 1");
    expect(dagster.received[1]?.query).toContain("statuses: [SUCCESS]");
  });

  it("reads failure metadata from a later page of the same run", async () => {
    const { runOrError: run } = runFailed.data;
    dagster.replies.push(
      {
        body: {
          data: {
            runOrError: {
              ...run,
              eventConnection: {
                cursor: "next",
                hasMore: true,
                events: [{ __typename: "LogMessageEvent" }],
              },
            },
          },
        },
      },
      {
        body: {
          data: {
            logsForRun: {
              __typename: "EventConnection",
              ...run.eventConnection,
            },
          },
        },
      },
    );
    expect((await dagsterRuns(dagster.url).get(run.runId))?.reason).toContain("The API said no");
    expect(dagster.received[1]?.variables).toMatchObject({ id: run.runId, after: "next" });
    expect(dagster.received[0]?.query).toMatch(/eventConnection\(limit:/);
  });

  it("returns the run status and flags incomplete reports at the event page cap", async () => {
    const { runOrError } = runQueued.data;
    const page = (index: number) => ({ cursor: String(index), hasMore: true, events: [] });
    dagster.replies.push(
      { body: { data: { runOrError: { ...runOrError, eventConnection: page(0) } } } },
      ...Array.from({ length: 9 }, (_, index) => ({
        body: {
          data: {
            logsForRun: { __typename: "EventConnection", ...page(index + 1) },
          },
        },
      })),
    );
    expect(await dagsterRuns(dagster.url).get(CHECK)).toMatchObject({
      status: "queued",
      eventsTruncated: true,
    });
    expect(
      dagster.received.filter(({ query }) => query.includes("query ReportEvents")),
    ).toHaveLength(9);
  });

  it("gives a failed run the whole error its code raised, on one line", async () => {
    dagster.replies.push({ body: runFailed });
    expect(await dagsterRuns(dagster.url).get("f4cdb323")).toMatchObject({
      status: "failed",
      job: "broken_load",
      reason: "ValueError: The API said no. second line",
    });
  });

  it("keeps the cause a loader names last, after the step it names first", async () => {
    dagster.replies.push({ body: runFailedLoader });
    const run = await dagsterRuns(dagster.url).get("d0253ce9");
    expect(run?.reason).toBe(
      "Pipeline execution failed at `step=extract` when processing package with `load_id=1795372732.1388392` with exception: <class 'dlt.extract.exceptions.ResourceExtractionError'> In processing pipe `pets`: extraction of resource `pets` in `generator` `paginate_resource` caused an exception: 500 Server Error: Internal Server Error for url: https://petstore.example.com/v2/pet/findByStatus?status=available",
    );
    expect(run?.failure).toEqual({ step: "old_load" });
  });

  it("gives the step that failed and what its job reported about the failure", async () => {
    dagster.replies.push({ body: runFailedReported });
    const run = await dagsterRuns(dagster.url).get("f67e4137");
    expect(run?.reason).toBe(
      'The extract step failed on resource pets. GET https://petstore.example.com/v2/pet/findByStatus?status=available answered HTTP 500 Internal Server Error. The response said: {"code": 500, "type": "unknown", "message": "something bad happened"}',
    );
    expect(run?.failure?.step).toBe("load_pets");
    expect(run?.failure?.details).toMatchObject({
      step: "extract",
      resource: "pets",
      status: "500",
      url: "https://petstore.example.com/v2/pet/findByStatus?status=available",
      response: '{"code": 500, "type": "unknown", "message": "something bad happened"}',
    });
    expect(run?.failure?.details?.["error"]).toContain("500 Server Error");
  });

  it("gives what a run's steps reported, once for each asset", async () => {
    dagster.replies.push({ body: runReported });
    const run = await dagsterRuns(dagster.url).get("0d2efb9b");
    expect(run?.reported).toEqual([
      {
        step: "raw__helpdesk__pipe_helpdesk_raw",
        asset: "raw/helpdesk/pipe_helpdesk_raw",
        details: {
          commit: "0123456789abcdef",
          dataset: "raw_helpdesk",
          hosts: '["api.helpdesk.example"]',
          tables: '["tickets"]',
          rows: "250",
        },
      },
    ]);
  });

  it("answers nothing for an id Dagster doesn't have", async () => {
    dagster.replies.push({ body: runMissing });
    expect(await dagsterRuns(dagster.url).get("nope")).toBeUndefined();
  });
});

it("reads run status without requesting reports, the queue, or timing estimates", async () => {
  dagster.replies.push({ body: runQueued });
  const peek = dagsterRuns(dagster.url).peek;
  if (peek === undefined) {
    throw new Error("Dagster must support status polling");
  }
  const queued = await peek(HISTORY);
  expect(queued?.status).toBe("queued");
  expect(queued?.reported).toBeUndefined();
  expect(dagster.received).toHaveLength(1);
  expect(dagster.received[0]?.query).not.toContain("eventConnection");
});

it("follows the selected check run's cursor to its report", async () => {
  const run = {
    runId: "check-1",
    status: "SUCCESS",
    tags: [],
    eventConnection: {
      events: [],
      cursor: "next",
      hasMore: true,
    },
  };
  dagster.replies.push(
    { body: { data: { runsOrError: { __typename: "Runs", results: [run] } } } },
    {
      body: {
        data: {
          logsForRun: {
            __typename: "EventConnection",
            cursor: "end",
            hasMore: false,
            events: [
              {
                __typename: "ExecutionStepOutputEvent",
                metadataEntries: [{ label: "commit", text: "abc" }],
              },
            ],
          },
        },
      },
    },
  );
  expect((await dagsterChecks(dagster.url).latest("orders"))?.commit).toBe("abc");
  expect(dagster.received[1]?.variables).toMatchObject({ id: "check-1", after: "next" });
  expect(dagster.received[0]?.query).toMatch(/eventConnection\(limit:/);
});

describe("history", () => {
  it("lists the window's runs of every job, newest first", async () => {
    dagster.replies.push({ body: window });
    const since = "2026-11-22T01:30:00.000Z";
    const { runs, truncated } = await dagsterRuns(dagster.url).history({ since, job: "any" });
    expect(truncated).toBe(false);
    expect(runs.map((run) => [run.job, run.status])).toEqual([
      ["source_check", "queued"],
      ["broken_load", "queued"],
      ["shopify_orders_history", "running"],
      ["shopify_orders_history", "succeeded"],
    ]);
    expect(runs[0]).not.toHaveProperty("backfillId");
    expect(runs[2]).toMatchObject({
      partition: "2026-11-02",
      backfill: true,
      backfillId: "abcdefgh",
    });
    expect(runs[3]).toMatchObject({
      backfillId: "abcdefgh",
      partitionRange: { first: "2026-10-26", last: "2026-11-01" },
    });
    expect(dagster.received[0]?.variables).toEqual({
      filter: { updatedAfter: 1795311000, pipelineName: "any" },
      limit: 501,
    });
  });
});

describe("cancel", () => {
  it("cancels a run", async () => {
    dagster.replies.push({ body: canceled });
    expect(await dagsterRuns(dagster.url).cancel(BROKEN)).toEqual({ canceled: true });
    expect(dagster.received[0]?.variables).toEqual({ id: BROKEN });
  });

  it("says why Dagster wouldn't cancel a run that has ended", async () => {
    dagster.replies.push({ body: cancelEnded });
    expect(await dagsterRuns(dagster.url).cancel("f4cdb323")).toEqual({
      canceled: false,
      reason:
        "Run f4cdb323-820f-4043-a9a7-29cfb35d6a0b could not be terminated due to having status FAILURE.",
    });
  });

  it("refuses an id Dagster doesn't have", async () => {
    dagster.replies.push({ body: cancelMissing });
    expect((await rejectionOf(dagsterRuns(dagster.url).cancel("nope"))).message).toMatch(
      "Dagster has no run nope.",
    );
  });
});

it("pages through successful trims and yields only applies with a recorded Dipper actor", async () => {
  const run = (runId: string, tags: { key: string; value: string }[]) => ({
    runId,
    status: "SUCCESS",
    jobName: "source_history_trim",
    creationTime: 0,
    tags,
  });
  const apply = { key: "dipper/trim-apply", value: "shopify_orders/2026-01-01" };
  const owner = { key: "dipper/started-by", value: "developer@example.test" };
  const olderPreviews = Array.from({ length: 199 }, (_, index) =>
    run(`preview-${String(index)}`, [owner]),
  );
  const page = (results: ReturnType<typeof run>[]) => ({
    body: { data: { runsOrError: { __typename: "Runs", results } } },
  });
  dagster.replies.push(
    page([run("unowned", [apply]), ...olderPreviews]),
    page([run("applied", [owner, apply])]),
  );
  const applies = dagsterDrops(dagster.url).finishedTrimApplies;
  if (applies === undefined) {
    throw new Error("Dagster must be able to list completed applies");
  }
  const candidates = [];
  for await (const candidate of applies()) {
    candidates.push(candidate);
  }
  expect(candidates).toEqual([{ id: "applied", startedBy: owner.value, applyKey: apply.value }]);
  expect(dagster.received[0]?.variables).toMatchObject({
    filter: { pipelineName: "source_history_trim", statuses: ["SUCCESS"] },
  });
  expect(dagster.received[1]?.variables).toMatchObject({ cursor: "preview-198" });
});
