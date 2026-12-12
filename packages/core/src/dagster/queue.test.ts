// Why a queued run waits, worked out as Dagster's queue takes runs: by priority, then oldest
// first, each as soon as no limit holds it back.
import { describe, expect, it } from "bun:test";
import { queueOf, type FlightRun, type QueueLimits } from "./queue.ts";

const NOW = 10_000;
const ONE_AT_A_TIME: QueueLimits = { atOnce: 1, tags: [] };

function run(runId: string, jobName: string, more: Partial<FlightRun> = {}): FlightRun {
  return { runId, jobName, status: "QUEUED", creationTime: NOW, tags: [], ...more };
}

const tags = (given: Record<string, string>) =>
  Object.entries(given).map(([key, value]) => ({ key, value }));

// What Isaac met: a pipe's check behind a week of history and two dbt checks.
const HISTORY = run("history", "shopify_orders_history", {
  status: "STARTED",
  creationTime: NOW - 700,
  startTime: NOW - 600,
  tags: tags({ "dagster/partition": "2026-11-02", "dagster/backfill": "abcdefgh" }),
});
const DBT_ONE = run("dbt-1", "dbt_check", {
  creationTime: NOW - 300,
  tags: tags({ "dipper/dbt-draft": "fct_orders", "dipper/started-by": "dev@acme.com" }),
});
const DBT_TWO = run("dbt-2", "dbt_check", { creationTime: NOW - 200 });
const PETSTORE = run("petstore", "source_check", {
  creationTime: NOW - 100,
  tags: tags({ "dipper/pipe-draft": "petstore", "dipper/started-by": "isaac@acme.com" }),
});
const USUAL = new Map([
  ["shopify_orders_history", 1080],
  ["dbt_check", 40],
]);

describe("queueOf", () => {
  it("names the runs a queued run waits behind, a backfill Dipper never started included", () => {
    const { runs, atOnce } = queueOf({
      runs: [PETSTORE, DBT_TWO, HISTORY, DBT_ONE],
      limits: ONE_AT_A_TIME,
      usual: USUAL,
      now: NOW,
    });
    expect(atOnce).toBe(1);
    expect(runs.map((each) => each.id)).toEqual(["history", "dbt-1", "dbt-2", "petstore"]);
    expect(runs[0]).toEqual({
      id: "history",
      job: "shopify_orders_history",
      status: "running",
      about: "partition 2026-11-02, part of a backfill",
      partition: "2026-11-02",
      backfill: true,
      queuedAt: "1970-01-01T02:35:00.000Z",
      startedAt: "1970-01-01T02:36:40.000Z",
      usualSeconds: 1080,
    });
    expect(runs[3]).toMatchObject({
      id: "petstore",
      status: "queued",
      about: "check of pipe petstore",
      startedBy: "isaac@acme.com",
      waiting: {
        place: 3,
        why: "Only one run goes at a time here, and 3 runs are ahead of it.",
        behind: [
          {
            id: "history",
            job: "shopify_orders_history",
            status: "running",
            remainingSeconds: 480,
          },
          { id: "dbt-1", status: "queued", about: "check of dbt model fct_orders" },
          { id: "dbt-2", job: "dbt_check", status: "queued", remainingSeconds: 40 },
        ],
        // The history week's 480 seconds left, then two 40-second checks.
        startsInSeconds: 560,
      },
    });
  });

  it("gives no wait where a job ahead has never succeeded", () => {
    const { runs } = queueOf({
      runs: [HISTORY, PETSTORE],
      limits: ONE_AT_A_TIME,
      usual: new Map(),
      now: NOW,
    });
    expect(runs[1]?.waiting).toEqual({
      place: 1,
      why: "Only one run goes at a time here, and 1 run is ahead of it.",
      behind: [
        {
          id: "history",
          job: "shopify_orders_history",
          status: "running",
          about: "partition 2026-11-02, part of a backfill",
          partition: "2026-11-02",
          backfill: true,
        },
      ],
    });
  });

  it("never gives a run that has overrun its usual time less than no time left", () => {
    const { runs } = queueOf({
      runs: [HISTORY, PETSTORE],
      limits: ONE_AT_A_TIME,
      usual: new Map([["shopify_orders_history", 60]]),
      now: NOW,
    });
    expect(runs[1]?.waiting?.startsInSeconds).toBe(0);
  });

  it("takes a higher priority first, then the oldest", () => {
    const refresh = run("refresh", "orders_load", {
      creationTime: NOW - 10,
      tags: tags({ "dagster/priority": "10" }),
    });
    const sweep = run("sweep", "roster_sweep", {
      creationTime: NOW - 500,
      tags: tags({ "dagster/priority": "-5" }),
    });
    const { runs } = queueOf({
      runs: [sweep, PETSTORE, HISTORY, refresh],
      limits: ONE_AT_A_TIME,
      usual: USUAL,
      now: NOW,
    });
    expect(runs.map((each) => each.id)).toEqual(["history", "refresh", "petstore", "sweep"]);
    expect(runs.map((each) => each.waiting?.place)).toEqual([undefined, 1, 2, 3]);
  });

  it("says nothing of a queued run Dagster is about to start", () => {
    const { runs } = queueOf({ runs: [PETSTORE], limits: ONE_AT_A_TIME, usual: USUAL, now: NOW });
    expect(runs).toEqual([
      {
        id: "petstore",
        job: "source_check",
        status: "queued",
        about: "check of pipe petstore",
        startedBy: "isaac@acme.com",
        queuedAt: "1970-01-01T02:45:00.000Z",
      },
    ]);
  });

  describe("with a limit per tag", () => {
    // Two runs at once, one per lane: a check runs beside a load, and behind another check.
    const lanes: QueueLimits = {
      atOnce: 2,
      tags: [{ key: "analytics/lane", perValue: true, limit: 1 }],
    };
    const lane = (value: string) => tags({ "analytics/lane": value });
    const load = run("load", "orders_load", {
      status: "STARTED",
      startTime: NOW - 100,
      tags: lane("load"),
    });
    const check = run("check", "source_check", { creationTime: NOW - 50, tags: lane("check") });
    const next = run("next", "dbt_check", { creationTime: NOW - 40, tags: lane("check") });
    const later = run("later", "mail_load", { creationTime: NOW - 30, tags: lane("load") });

    it("lets a check start beside a load, and names only its own lane's runs ahead", () => {
      const { runs } = queueOf({
        runs: [load, check, next, later],
        limits: lanes,
        usual: new Map([["source_check", 20]]),
        now: NOW,
      });
      expect(runs.map((each) => [each.id, each.waiting?.place])).toEqual([
        ["load", undefined],
        ["check", undefined],
        ["next", 1],
        ["later", 2],
      ]);
      expect(runs[2]?.waiting).toEqual({
        place: 1,
        why: "Runs like this one go one at a time, and 1 run is ahead of it.",
        behind: [{ id: "check", job: "source_check", status: "queued", remainingSeconds: 20 }],
        startsInSeconds: 20,
      });
      expect(runs[3]?.waiting?.behind.map((each) => each.id)).toEqual(["load"]);
    });

    it("limits one value of a tag, or every run that carries the tag", () => {
      const limits: QueueLimits = {
        tags: [
          { key: "analytics/lane", value: "check", perValue: false, limit: 1 },
          { key: "team", perValue: false, limit: 1 },
        ],
      };
      const mine = run("mine", "a", { creationTime: NOW - 9, tags: tags({ team: "x" }) });
      const theirs = run("theirs", "b", { creationTime: NOW - 8, tags: tags({ team: "y" }) });
      const { runs } = queueOf({
        runs: [load, later, check, next, mine, theirs],
        limits,
        usual: new Map(),
        now: NOW,
      });
      // Loads aren't limited at all, checks go one at a time, and team's values share one count.
      expect(runs.map((each) => [each.id, each.waiting?.place])).toEqual([
        ["load", undefined],
        ["check", undefined],
        ["next", 1],
        ["later", undefined],
        ["mine", undefined],
        ["theirs", 2],
      ]);
    });
  });
});
