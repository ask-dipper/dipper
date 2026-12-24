// Stopping a history load on a Dagster that doesn't allow it
// (docs/dagster-conventions.md#a-start-only-connection). It also stops the load's runs, so both the
// history load and each of its runs must allow it.
import { afterEach, beforeEach, expect, it } from "bun:test";
import { historyGoing } from "../loads/history.ts";
import { dagsterPorts } from "./client.ts";
import { startFakeDagster, type FakeDagster } from "./fake.ts";

let fake: FakeDagster;
beforeEach(async () => {
  fake = await startFakeDagster();
});
afterEach(() => {
  fake.close();
});

const backfill = (cancel: boolean, terminate: boolean, status = "REQUESTED") => ({
  data: {
    partitionBackfillOrError: {
      __typename: "PartitionBackfill",
      id: "abcdefgh",
      status,
      numPartitions: 1,
      partitionNames: ["2026-11-17"],
      timestamp: 1_795_000_000,
      endTimestamp: null,
      hasCancelPermission: cancel,
      tags: [],
      runs: [
        {
          status: "STARTED",
          hasTerminatePermission: terminate,
          tags: [{ key: "dagster/partition", value: "2026-11-17" }],
        },
      ],
    },
  },
});

const refused: [string, boolean, boolean][] = [
  ["the history load", false, true],
  ["one of its runs", true, false],
];
it.each(refused)("sends nothing when %s can't be stopped", async (_which, cancel, terminate) => {
  fake.replyTo = () => ({ body: backfill(cancel, terminate) });
  const { histories } = dagsterPorts(fake.url);
  expect(await histories.get("abcdefgh", undefined)).toMatchObject({ cancelable: false });
  const canceled = histories.cancel("abcdefgh", undefined).catch((error: unknown) => error);
  expect(await canceled).toMatchObject({ code: "forbidden" });
  expect(fake.received.filter(({ query }) => query.startsWith("mutation"))).toEqual([]);
});

it("leaves a history load that can be stopped unmarked", async () => {
  fake.replyTo = () => ({ body: backfill(true, true) });
  const found = await dagsterPorts(fake.url).histories.get("abcdefgh", undefined);
  expect(found).toMatchObject({ id: "abcdefgh" });
  expect(found).not.toHaveProperty("cancelable");
});

it("counts a history load as going while Dagster stops its runs after an error", async () => {
  const { histories } = dagsterPorts(fake.url);
  fake.replyTo = () => ({ body: backfill(true, true, "FAILING") });
  const found = await histories.get("abcdefgh", undefined);
  expect(found.status).toBe("canceling");
  expect(historyGoing(found)).toBe(true);
  fake.replyTo = () => ({ body: backfill(true, true, "FAILED") });
  expect(await histories.get("abcdefgh", undefined)).toMatchObject({ status: "failed" });
});
