// A launch needs the status of earlier backfills, without fetching thousands of runs.
import { expect, it, onTestFinished } from "bun:test";
import { dagsterAsk } from "./client.ts";
import { startFakeDagster } from "./fake.ts";
import { historiesThrough } from "./history.ts";

it("checks for a conflicting backfill without fetching run details", async () => {
  const fake = await startFakeDagster();
  onTestFinished(() => {
    fake.close();
  });
  const histories = historiesThrough(fake.url, dagsterAsk(fake.url), async (name) =>
    Promise.resolve({
      load: { name, title: name, location: "loads", settings: [], schedules: [] },
      selector: { repositoryLocationName: "loads", repositoryName: "repo", jobName: name },
      ops: new Map(),
      scheduleIds: new Map(),
    }),
  );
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
