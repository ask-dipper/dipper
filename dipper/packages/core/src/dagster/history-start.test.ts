// The days and tables a launch asks Dagster to load, and the checks before it starts.
import { expect, it, onTestFinished } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { dagsterAsk } from "./client.ts";
import { startFakeDagster } from "./fake.ts";
import { historiesThrough } from "./history.ts";

async function setup() {
  const fake = await startFakeDagster();
  onTestFinished(() => {
    fake.close();
  });
  const histories = historiesThrough(fake.url, dagsterAsk(fake.url), async (name) =>
    Promise.resolve({
      load: { name, title: name, location: "loads", jobRole: "load", settings: [], schedules: [] },
      selector: { repositoryLocationName: "loads", repositoryName: "repo", jobName: name },
      ops: new Map(),
      scheduleIds: new Map(),
    }),
  );
  return { fake, histories };
}

const first = "2026-01-01";
const last = "2026-01-02";

function table(name: string, endKey: string, status = "MATERIALIZED") {
  return {
    assetKey: { path: ["raw", "store", name] },
    partitionDefinition: { type: "TIME_WINDOW", fmt: "%Y-%m-%d" },
    backfillPolicy: { maxPartitionsPerRun: 2 },
    assetPartitionStatuses: {
      __typename: "TimePartitionStatuses",
      ranges: [{ startKey: first, endKey, status }],
    },
  };
}

it.each([false, true])("selects missing tables unless reloading (reload: %s)", async (reload) => {
  const { fake, histories } = await setup();
  const complete = table("orders", last);
  const partial = table("items", first);
  const failed = table("returns", last, "FAILED");
  fake.replies.push(
    {
      body: {
        data: {
          assetNodes: [
            complete,
            partial,
            failed,
            { ...table("stock", last), partitionDefinition: null },
          ],
          pipelineOrError: {
            __typename: "Pipeline",
            partitionKeysOrError: {
              __typename: "PartitionKeys",
              partitionKeys: [first, last, "2026-01-03"],
            },
          },
          partitionSetOrError: { __typename: "PartitionSet", backfills: [] },
        },
      },
    },
    {
      body: {
        data: {
          launchPartitionBackfill: { __typename: "LaunchBackfillSuccess", backfillId: "one" },
        },
      },
    },
    {
      body: {
        data: {
          partitionBackfillOrError: {
            id: "one",
            status: "REQUESTED",
            numPartitions: 2,
            partitionNames: [first, last],
            timestamp: 1_795_000_000,
            endTimestamp: null,
            hasCancelPermission: true,
            tags: [],
            runs: [],
          },
        },
      },
    },
  );
  const started = await histories.start({ load: "store_load", tags: {}, reload, to: last });
  expect(started).toMatchObject({ runs: 1, alreadyLoaded: 0 });
  const selected = reload ? [complete, partial, failed] : [partial, failed];
  expect(fake.received[1]?.variables).toMatchObject({
    params: {
      partitionNames: [first, last],
      assetSelection: selected.map((node) => node.assetKey),
    },
  });
});

it("checks for a conflicting backfill without fetching run details", async () => {
  const { fake, histories } = await setup();
  const reply = {
    body: {
      data: {
        assetNodes: [
          {
            assetKey: { path: ["orders"] },
            partitionDefinition: { type: "TIME_WINDOW", fmt: "%Y-%m-%d" },
            backfillPolicy: null,
            assetPartitionStatuses: { __typename: "TimePartitionStatuses", ranges: [] },
          },
        ],
        pipelineOrError: {
          __typename: "Pipeline",
          partitionKeysOrError: { __typename: "PartitionKeys", partitionKeys: ["2026-01-01"] },
        },
        partitionSetOrError: {
          __typename: "PartitionSet",
          backfills: [{ id: "busy", status: "CANCELING" }],
        },
      },
    },
  };
  fake.replies.push(reply, reply);
  expect(await histories.plan("orders")).toMatchObject({
    blockedBy: "busy",
    days: { missingDays: 1 },
  });
  const result = histories.start({ load: "orders", tags: {}, reload: false });
  expect(await result.catch((error: unknown) => error)).toMatchObject({ code: "conflict" });
  expect(fake.received).toHaveLength(2);
  for (const { query } of fake.received) {
    expect(query).not.toContain("runs(");
    expect(query).not.toContain("partitionNames");
  }
});

it("can stop a history load that is failing, as its runs may still be going", async () => {
  const { fake, histories } = await setup();
  const failing = {
    ...{ id: "busy", status: "FAILING", numPartitions: 1, partitionNames: [first] },
    ...{ timestamp: 1, endTimestamp: null, hasCancelPermission: true, tags: [] },
    runs: [{ status: "STARTED", hasTerminatePermission: true, tags: [] }],
  };
  const reply = (data: object) => ({ body: { data } });
  fake.replies.push(
    reply({ partitionBackfillOrError: { __typename: "PartitionBackfill", ...failing } }),
    reply({ cancelPartitionBackfill: { __typename: "CancelBackfillSuccess" } }),
    reply({
      partitionBackfillOrError: { __typename: "PartitionBackfill", unfinishedRuns: [] },
    }),
    reply({
      partitionBackfillOrError: {
        ...{ __typename: "PartitionBackfill", ...failing },
        status: "CANCELING",
      },
    }),
  );
  expect(await histories.cancel("busy")).toMatchObject({ status: "canceling" });
});

/** A load kept by day, with its keys and history loads as Dagster answers, or fails to. */
const listing = (answers: { keys?: object; backfills?: object }) => ({
  body: {
    data: {
      assetNodes: [table("orders", first)],
      pipelineOrError: {
        __typename: "Pipeline",
        partitionKeysOrError: answers.keys ?? {
          __typename: "PartitionKeys",
          partitionKeys: [first, last],
        },
      },
      partitionSetOrError: answers.backfills ?? { __typename: "PartitionSet", backfills: [] },
    },
  },
});
const start = { load: "orders", tags: {}, reload: false };
const failed = { __typename: "PythonError", message: "The database is locked." };

it("starts nothing while Dagster can't say whether a history load already runs", async () => {
  const { fake, histories } = await setup();
  fake.replyTo = () => listing({ backfills: failed });
  const refusal = {
    code: "upstream",
    message: "Dagster couldn't list the history loads of orders (PythonError).",
  };
  expect(await rejectionOf(histories.start(start))).toMatchObject(refusal);
  expect(await rejectionOf(histories.plan("orders"))).toMatchObject(refusal);
  expect(await rejectionOf(histories.read("orders"))).toMatchObject(refusal);
  expect(fake.received.filter(({ query }) => query.startsWith("mutation"))).toEqual([]);
});

it("never says a load kept by day has no days when Dagster can't read them", async () => {
  const { fake, histories } = await setup();
  fake.replyTo = () => listing({ keys: { __typename: "PartitionSubsetDeserializationError" } });
  expect(await rejectionOf(histories.plan("orders"))).toMatchObject({
    code: "upstream",
    message: "Dagster couldn't read the days of orders (PartitionSubsetDeserializationError).",
  });
});

it("gives the history load it started even when Dagster can't read it back", async () => {
  const { fake, histories } = await setup();
  fake.replies.push(
    listing({}),
    {
      body: {
        data: {
          launchPartitionBackfill: { __typename: "LaunchBackfillSuccess", backfillId: "one" },
        },
      },
    },
    { status: 503, body: {} },
  );
  expect(await histories.start(start)).toMatchObject({
    historyLoad: { id: "one", status: "running", from: last, to: last, days: 1, loaded: 0 },
    alreadyLoaded: 1,
    runs: 1,
  });
});

it("says so when it can't find the runs of a history load it stopped", async () => {
  const { fake, histories } = await setup();
  const going = {
    ...{ id: "busy", status: "REQUESTED", numPartitions: 1, partitionNames: [first] },
    ...{ timestamp: 1, endTimestamp: null, hasCancelPermission: true, tags: [] },
    runs: [{ status: "STARTED", hasTerminatePermission: true, tags: [] }],
  };
  fake.replies.push(
    ...[
      { partitionBackfillOrError: { __typename: "PartitionBackfill", ...going } },
      { cancelPartitionBackfill: { __typename: "CancelBackfillSuccess" } },
      { partitionBackfillOrError: failed },
    ].map((data) => ({ body: { data } })),
  );
  expect(await rejectionOf(histories.cancel("busy"))).toMatchObject({
    code: "upstream",
    message:
      "History load busy starts no more runs, but Dagster couldn't list those queued or running to stop them (PythonError).",
  });
});
