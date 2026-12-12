// A load's days and history loads, against a fake Dagster answering with replies recorded from
// Dagster 1.13.25, with each run's tags cut to those that name its days. toy_load keeps two
// tables by day, raw/toy/orders and raw/toy/lines, seven days a run, and one table it reads whole.
// Its four oldest history loads were started before it had a backfill policy, so each of their
// runs loads one day.
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { dagsterHistory } from "./client.ts";
import { jobReplies, startFakeDagster, type FakeDagster } from "./fake.ts";
import cancel from "./fixtures/history-cancel.json" with { type: "json" };
import canceling from "./fixtures/history-canceling.json" with { type: "json" };
import days from "./fixtures/history-days.json" with { type: "json" };
import daysRunning from "./fixtures/history-days-running.json" with { type: "json" };
import launched from "./fixtures/history-launched.json" with { type: "json" };
import listing from "./fixtures/history-listing.json" with { type: "json" };
import missing from "./fixtures/history-missing.json" with { type: "json" };
import running from "./fixtures/history-running.json" with { type: "json" };
import started from "./fixtures/history-started.json" with { type: "json" };
import stopped from "./fixtures/history-stopped.json" with { type: "json" };
import unfinished from "./fixtures/history-unfinished.json" with { type: "json" };
import whole from "./fixtures/history-whole.json" with { type: "json" };

let dagster: FakeDagster;

beforeEach(async () => {
  dagster = await startFakeDagster();
});

afterEach(() => {
  dagster.close();
});

const tags = { "dipper/started-by": "li@acme.com", "dipper/surface": "cli" };

/** The replies to reading toy_load's job, then its days and history loads. */
const toyLoad = (history: unknown) => [...jobReplies(listing, "toy_load"), { body: history }];

/** The days of 2026 from one day of the month to another, as Dagster names them. */
const dates = (month: string, from: number, to: number): string[] =>
  Array.from(
    { length: to - from + 1 },
    (_, at) => `2026-${month}-${String(from + at).padStart(2, "0")}`,
  );

/** What Dagster was asked to launch, or undefined when nothing was. */
const launchedWith = () =>
  dagster.received.find(({ query }) => query.includes("launchPartitionBackfill"))?.variables;

describe("read", () => {
  it("does not count retired days but keeps the earlier history runs", async () => {
    const trimmed = structuredClone(days);
    trimmed.data.pipelineOrError.partitionKeysOrError.partitionKeys = dates("10", 18, 22);
    dagster.replies.push(...toyLoad(trimmed));
    const history = await dagsterHistory(dagster.url).read("toy_load");
    expect(history.days).toEqual({
      first: "2026-10-18",
      last: "2026-10-22",
      perRun: 5,
      loaded: 3,
      missingDays: 2,
      missing: [{ from: "2026-10-21", to: "2026-10-22" }],
    });
    expect(history.historyLoads[0]?.from).toBe("2026-09-01");
  });

  it("counts a day loaded only when every table kept by day has it, and lists history loads newest first", async () => {
    dagster.replies.push(...toyLoad(days));
    const history = await dagsterHistory(dagster.url).read("toy_load");
    expect(history.days).toEqual({
      first: "2026-06-01",
      last: "2026-11-26",
      perRun: 7,
      loaded: 46,
      missingDays: 133,
      // Orders has 2026-09-01 to 2026-09-05, but lines doesn't.
      missing: [
        { from: "2026-06-04", to: "2026-06-30" },
        { from: "2026-07-21", to: "2026-07-31" },
        { from: "2026-08-21", to: "2026-10-17" },
        { from: "2026-10-21", to: "2026-11-26" },
      ],
    });
    expect(history.historyLoads.map(({ id }) => id)).toEqual([
      "vnlhjvqh",
      "kvjtclec",
      "lnomkgjq",
      "fkmvolgm",
      "pvzmakng",
    ]);
    expect(history.historyLoads.slice(0, 2)).toEqual([
      {
        id: "vnlhjvqh",
        status: "succeeded",
        from: "2026-09-01",
        to: "2026-09-05",
        days: 5,
        loaded: 5,
        failed: 0,
        canceled: 0,
        startedAt: "2026-11-26T15:14:09.795Z",
        endedAt: "2026-11-26T15:15:35.180Z",
        startedBy: "li@acme.com",
      },
      // Started before the backfill policy: Dagster's own counts fail on it.
      {
        id: "kvjtclec",
        status: "canceled",
        from: "2026-10-01",
        to: "2026-10-20",
        days: 20,
        loaded: 3,
        failed: 0,
        canceled: 17,
        startedAt: "2026-11-26T14:51:30.401Z",
        endedAt: "2026-11-26T14:52:13.239Z",
      },
    ]);
    expect(dagster.received[2]?.variables).toEqual({
      pipeline: {
        repositoryLocationName: "defs.py",
        repositoryName: "__repository__",
        pipelineName: "toy_load",
      },
      repository: { repositoryLocationName: "defs.py", repositoryName: "__repository__" },
      set: "toy_load_partition_set",
      limit: 5,
    });
  });

  it("gives no days for a load that reads its source whole", async () => {
    dagster.replies.push(...jobReplies(listing, "whole_load"), { body: whole });
    expect(await dagsterHistory(dagster.url).read("whole_load")).toEqual({
      load: "whole_load",
      historyLoads: [],
    });
  });
});

describe("get", () => {
  it("reads one history load by id directly without listing newest backfills", async () => {
    dagster.replies.push({ body: running });
    expect(await dagsterHistory(dagster.url).get("uvgtejbk")).toMatchObject({
      id: "uvgtejbk",
      status: "running",
    });
    expect(dagster.received).toHaveLength(1);
    expect(dagster.received[0]?.variables).toEqual({ id: "uvgtejbk" });
    expect(dagster.received[0]?.query).toContain("partitionBackfillOrError");
  });

  it("throws not_found when Dagster has no such history load", async () => {
    dagster.replies.push({ body: missing });
    expect(await rejectionOf(dagsterHistory(dagster.url).get("nope"))).toMatchObject({
      code: "not_found",
      message: "There is no history load nope.",
    });
  });
});

describe("start", () => {
  const asked = { load: "toy_load", from: "2026-07-15", to: "2026-09-20", tags };

  it("launches once when two clients start the same load together", async () => {
    const [names, job] = jobReplies(listing, asked.load);
    let active = false;
    dagster.replyTo = (query) => {
      if (query.includes("query Names")) {
        return names;
      }
      if (query.includes("query Job")) {
        return job;
      }
      if (query.includes("query History(")) {
        return { body: active ? daysRunning : days };
      }
      if (query.includes("launchPartitionBackfill")) {
        active = true;
        return { body: launched };
      }
      return { body: started };
    };
    const start = async () => dagsterHistory(dagster.url).start({ ...asked, reload: false });
    const outcomes = await Promise.allSettled([start(), start()]);
    expect(outcomes).toMatchObject([
      { status: "fulfilled", value: { historyLoad: { id: "uvgtejbk" } } },
      {
        status: "rejected",
        reason: {
          code: "conflict",
          message:
            "History load uvgtejbk of toy_load is still running. Wait for it to end, or stop it with load.history.cancel.",
        },
      },
    ]);
    expect(
      dagster.received.filter(({ query }) => query.includes("launchPartitionBackfill")),
    ).toHaveLength(1);
  });

  it("leaves out days already loaded, and loads only the tables kept by day", async () => {
    dagster.replies.push(...toyLoad(days), { body: launched }, { body: started });
    const outcome = await dagsterHistory(dagster.url).start({ ...asked, reload: false });
    expect(outcome).toMatchObject({
      historyLoad: { id: "uvgtejbk", status: "running", from: "2026-07-21", to: "2026-09-20" },
      alreadyLoaded: 26,
      // 11 days in July, then 31 from 2026-08-21: 2 runs and 5.
      runs: 7,
    });
    expect(launchedWith()).toEqual({
      params: {
        selector: {
          partitionSetName: "toy_load_partition_set",
          repositorySelector: {
            repositoryLocationName: "defs.py",
            repositoryName: "__repository__",
          },
        },
        partitionNames: [...dates("07", 21, 31), ...dates("08", 21, 31), ...dates("09", 1, 20)],
        assetSelection: [{ path: ["raw", "toy", "lines"] }, { path: ["raw", "toy", "orders"] }],
        tags: [
          { key: "dipper/started-by", value: "li@acme.com" },
          { key: "dipper/surface", value: "cli" },
        ],
        title: "History of Toy",
        description: "42 days from 2026-07-21 to 2026-09-20.",
      },
    });
  });

  it("loads every day asked for again with reload", async () => {
    dagster.replies.push(...toyLoad(days), { body: launched }, { body: started });
    const outcome = await dagsterHistory(dagster.url).start({ ...asked, reload: true });
    expect(outcome).toMatchObject({ alreadyLoaded: 0, runs: 10 });
    expect(launchedWith()).toMatchObject({
      params: {
        partitionNames: [...dates("07", 15, 31), ...dates("08", 1, 31), ...dates("09", 1, 20)],
      },
    });
  });

  it("starts nothing when every day asked for is loaded", async () => {
    dagster.replies.push(...toyLoad(days));
    const outcome = await dagsterHistory(dagster.url).start({
      load: "toy_load",
      from: "2026-07-01",
      to: "2026-07-20",
      reload: false,
      tags,
    });
    expect(outcome).toEqual({ alreadyLoaded: 20, runs: 0 });
    expect(launchedWith()).toBeUndefined();
  });

  it("refuses while another history load of the load is running, and starts nothing", async () => {
    dagster.replies.push(...toyLoad(daysRunning));
    expect(
      await rejectionOf(dagsterHistory(dagster.url).start({ ...asked, reload: false })),
    ).toMatchObject({
      code: "conflict",
      message:
        "History load uvgtejbk of toy_load is still running. Wait for it to end, or stop it with load.history.cancel.",
    });
    expect(launchedWith()).toBeUndefined();
  });

  it.each([
    [
      { from: "2026-05-31" },
      "2026-05-31 isn't a day of toy_load. Its days run from 2026-06-01 to 2026-11-26.",
    ],
    [{ from: "2026-09-20", to: "2026-09-01" }, "from, 2026-09-20, is after to, 2026-09-01."],
  ])("refuses days it doesn't have (%o)", async (days_, message) => {
    dagster.replies.push(...toyLoad(days));
    expect(
      await rejectionOf(
        dagsterHistory(dagster.url).start({ load: "toy_load", reload: false, tags, ...days_ }),
      ),
    ).toMatchObject({ code: "invalid_input", message });
  });

  it("refuses a load that reads its source whole", async () => {
    dagster.replies.push(...jobReplies(listing, "whole_load"), { body: whole });
    expect(
      await rejectionOf(
        dagsterHistory(dagster.url).start({ load: "whole_load", reload: false, tags }),
      ),
    ).toMatchObject({
      code: "invalid_input",
      message:
        "whole_load has no past days to load: it reads its source whole each run, so load.start brings it up to date.",
    });
  });

  it("reports a refused launch and lets the next start try again", async () => {
    const refused = { __typename: "UnauthorizedError", message: "No." };
    dagster.replies.push(...toyLoad(days), {
      body: { data: { launchPartitionBackfill: refused } },
    });
    expect(
      await rejectionOf(dagsterHistory(dagster.url).start({ ...asked, reload: false })),
    ).toMatchObject({ code: "forbidden" });
    dagster.replies.push(...toyLoad(days), { body: launched }, { body: started });
    expect(await dagsterHistory(dagster.url).start({ ...asked, reload: false })).toMatchObject({
      historyLoad: { id: "uvgtejbk" },
    });
  });
});

describe("cancel", () => {
  it("stops new runs, then stops the runs already queued or running", async () => {
    dagster.replies.push(
      { body: running },
      { body: cancel },
      { body: unfinished },
      { body: stopped },
      { body: canceling },
    );
    expect(await dagsterHistory(dagster.url).cancel("uvgtejbk")).toMatchObject({
      id: "uvgtejbk",
      status: "canceling",
    });
    expect(dagster.received[1]?.variables).toEqual({ id: "uvgtejbk" });
    expect(dagster.received[1]?.query).toContain("cancelPartitionBackfill");
    expect(dagster.received[3]?.query).toContain("terminateRuns");
    expect(dagster.received[3]?.variables).toEqual({
      ids: unfinished.data.partitionBackfillOrError.unfinishedRuns.map(({ runId }) => runId),
    });
  });

  it("says when there is no such history load", async () => {
    dagster.replies.push({ body: missing });
    expect(await rejectionOf(dagsterHistory(dagster.url).cancel("nope"))).toMatchObject({
      code: "not_found",
      message: "There is no history load nope.",
    });
  });

  it("refuses one that has ended, and stops nothing", async () => {
    const [ended] = days.data.partitionSetOrError.backfills;
    dagster.replies.push({
      body: { data: { partitionBackfillOrError: { __typename: "PartitionBackfill", ...ended } } },
    });
    expect(await rejectionOf(dagsterHistory(dagster.url).cancel("vnlhjvqh"))).toMatchObject({
      code: "conflict",
      message: "History load vnlhjvqh has already ended (succeeded), so there is nothing to stop.",
    });
    expect(dagster.received).toHaveLength(1);
  });
});
