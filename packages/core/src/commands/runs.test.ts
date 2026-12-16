import { afterEach, describe, expect, it, vi } from "bun:test";
import { fakeTimers, restoreClock, currentClock } from "../../../../scripts/test/clock.ts";
import type { LoadRunner } from "../loads/runner.ts";
import { runCommand } from "../registry.ts";
import type { ActiveRun, OneRun, Runs } from "../loads/run-reader.ts";
import { contextIn } from "./client-repo.ts";

const CUBE = { apiUrl: "http://127.0.0.1:1", secret: "test" };

const HISTORY: ActiveRun = {
  id: "r-history",
  job: "shopify_orders_history",
  status: "running",
  about: "partition 2026-11-02, part of a backfill",
  partition: "2026-11-02",
  backfill: true,
  queuedAt: "2026-11-22T02:00:00.000Z",
  startedAt: "2026-11-22T02:00:05.000Z",
  usualSeconds: 1080,
};
const WAITING = {
  place: 1,
  why: "Only one run goes at a time here, and 1 run is ahead of it.",
  behind: [
    {
      id: "r-history",
      job: "shopify_orders_history",
      status: "running" as const,
      remainingSeconds: 480,
    },
  ],
  startsInSeconds: 480,
};
const CHECK: ActiveRun = {
  id: "r-check",
  job: "source_check",
  status: "queued",
  about: "check of pipe petstore",
  queuedAt: "2026-11-22T02:10:00.000Z",
  waiting: WAITING,
};
const QUEUED: OneRun = {
  id: "r-check",
  status: "queued",
  job: "source_check",
  queuedAt: "2026-11-22T02:10:00.000Z",
};
const DONE: OneRun = { ...QUEUED, status: "succeeded", endedAt: "2026-11-22T02:20:00.000Z" };

const LOG = {
  events: [
    {
      at: "2026-11-22T02:10:05.000Z",
      level: "ERROR",
      kind: "ExecutionStepFailure",
      step: "check_source_draft",
      message: "Execution of step failed. PipeError: 401 from the API",
    },
  ],
  earlier: true,
};

function stub(one: OneRun | undefined = QUEUED) {
  return {
    active: vi.fn<Runs["active"]>().mockResolvedValue({ runs: [HISTORY, CHECK], atOnce: 1 }),
    get: vi.fn<Runs["get"]>().mockResolvedValue(one),
    history: vi.fn<Runs["history"]>().mockResolvedValue({
      runs: [QUEUED, { ...DONE, id: "r-old" }],
      truncated: false,
    }),
    logs: vi.fn<Runs["logs"]>().mockResolvedValue(LOG),
    cancel: vi.fn<Runs["cancel"]>().mockResolvedValue({ canceled: true }),
  };
}

const as = (email: string, runs: Runs) => ({ ...contextIn("/nowhere", email, CUBE), runs });

afterEach(() => {
  restoreClock();
});

describe("run.list", () => {
  it("lists every run in flight for a viewer", async () => {
    expect(await runCommand("run.list", {}, as("sam@acme.com", stub()))).toEqual({
      ok: true,
      result: { runs: [HISTORY, CHECK], atOnce: 1 },
    });
  });

  it("says runs aren't set up where there is no Dagster", async () => {
    const context = contextIn("/nowhere", "sam@acme.com", CUBE);
    expect(await runCommand("run.list", {}, context)).toEqual({
      ok: false,
      error: { code: "not_set_up", message: "Runs aren't set up here. Set DIPPER_DAGSTER_URL." },
    });
  });
});

describe("run.get", () => {
  it("says why a queued run waits", async () => {
    expect(await runCommand("run.get", { run: "r-check" }, as("sam@acme.com", stub()))).toEqual({
      ok: true,
      result: { ...QUEUED, waiting: WAITING },
    });
  });

  it("refuses an id Dagster doesn't have", async () => {
    const missing = stub();
    missing.get.mockResolvedValue(undefined);
    expect(await runCommand("run.get", { run: "nope" }, as("sam@acme.com", missing))).toMatchObject(
      {
        ok: false,
        error: {
          code: "not_found",
          message: "Dagster has no run nope. run.list gives the runs' ids.",
        },
      },
    );
  });
});

describe("run.history", () => {
  it("reads the last day unless told, and says why its queued runs wait", async () => {
    fakeTimers({ toFake: ["Date"], now: new Date("2026-11-22T03:00:00Z") });
    const runs = stub();
    expect(await runCommand("run.history", {}, as("sam@acme.com", runs))).toEqual({
      ok: true,
      result: {
        runs: [
          { ...QUEUED, waiting: WAITING },
          { ...DONE, id: "r-old" },
        ],
        truncated: false,
      },
    });
    expect(runs.history.mock.calls[0]?.[0]).toEqual({ since: "2026-11-21T03:00:00.000Z" });
  });

  it("reads a whole week asked for a moment ago, as the Data health page asks", async () => {
    fakeTimers({ toFake: ["Date"], now: new Date("2026-11-22T03:00:02Z") });
    const runs = stub();
    expect(
      await runCommand(
        "run.history",
        { since: "2026-11-15T03:00:00.000Z" },
        as("sam@acme.com", runs),
      ),
    ).toMatchObject({ ok: true });
    expect(runs.history.mock.calls[0]?.[0]).toEqual({ since: "2026-11-15T03:00:00.000Z" });
  });

  it("refuses a window longer than a week, and a since that isn't a time", async () => {
    fakeTimers({ toFake: ["Date"], now: new Date("2026-11-22T03:00:00Z") });
    const context = as("sam@acme.com", stub());
    expect(
      await runCommand("run.history", { since: "2026-11-01T00:00:00Z" }, context),
    ).toMatchObject({
      error: { code: "invalid_input", message: "Runs can be read at most 7 days back." },
    });
    expect(await runCommand("run.history", { since: "yesterday" }, context)).toMatchObject({
      error: { code: "invalid_input" },
    });
  });
});

describe("run.wait", () => {
  it("answers once the run has ended, asking Dagster again as it waits", async () => {
    fakeTimers();
    const runs = stub();
    runs.get.mockResolvedValueOnce(QUEUED).mockResolvedValueOnce(QUEUED).mockResolvedValue(DONE);
    const waited = runCommand("run.wait", { run: "r-check" }, as("sam@acme.com", runs));
    await currentClock().tickAsync(4000);
    expect(await waited).toEqual({ ok: true, result: { ...DONE, ended: true } });
    expect(runs.get).toHaveBeenCalledTimes(3);
  });

  it("polls status and loads the final run's reports once", async () => {
    fakeTimers();
    const runs = stub(DONE);
    const peek = vi.fn<Runs["get"]>().mockResolvedValueOnce(QUEUED).mockResolvedValue(DONE);
    const waited = runCommand(
      "run.wait",
      { run: "r-check" },
      as("sam@acme.com", { ...runs, peek }),
    );
    await currentClock().tickAsync(2000);
    expect(await waited).toEqual({ ok: true, result: { ...DONE, ended: true } });
    expect(peek).toHaveBeenCalledTimes(2);
    expect(runs.get).toHaveBeenCalledTimes(1);
    expect(runs.active).not.toHaveBeenCalled();
  });

  it("gives up after the seconds it was given, with why the run still waits", async () => {
    fakeTimers();
    const runs = stub();
    const waited = runCommand("run.wait", { run: "r-check", seconds: 5 }, as("sam@acme.com", runs));
    await currentClock().tickAsync(5000);
    expect(await waited).toEqual({
      ok: true,
      result: { ...QUEUED, waiting: WAITING, ended: false },
    });
  });

  it("refuses to wait longer than two minutes", async () => {
    expect(
      await runCommand("run.wait", { run: "r-check", seconds: 600 }, as("sam@acme.com", stub())),
    ).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  });
});

describe("run.logs", () => {
  it("gives a developer the run and its latest lines", async () => {
    const runs = stub(DONE);
    expect(
      await runCommand("run.logs", { run: "r-check", lines: 5 }, as("omar@acme.com", runs)),
    ).toEqual({ ok: true, result: { run: DONE, ...LOG } });
    expect(runs.logs.mock.calls[0]?.slice(0, 2)).toEqual(["r-check", 5]);
  });

  it("refuses a viewer", async () => {
    const runs = stub();
    expect(await runCommand("run.logs", { run: "r-check" }, as("sam@acme.com", runs))).toEqual({
      ok: false,
      error: { code: "forbidden", message: "run.logs needs the developer role or higher." },
    });
    expect(runs.logs).not.toHaveBeenCalled();
  });
});

describe("run.cancel", () => {
  it.each(["omar@acme.com"])("cancels a run for %s", async (email) => {
    const runs = stub();
    runs.get.mockResolvedValueOnce(QUEUED).mockResolvedValue({ ...QUEUED, status: "canceled" });
    expect(await runCommand("run.cancel", { run: "r-check" }, as(email, runs))).toEqual({
      ok: true,
      result: { run: { ...QUEUED, status: "canceled" } },
    });
    expect(runs.cancel.mock.calls[0]?.[0]).toBe("r-check");
  });

  it.each(["sam@acme.com", "nia@acme.com"])("refuses %s, who isn't a developer", async (email) => {
    const runs = stub();
    expect(await runCommand("run.cancel", { run: "r-check" }, as(email, runs))).toEqual({
      ok: false,
      error: { code: "forbidden", message: "run.cancel needs the developer role or higher." },
    });
    expect(runs.cancel).not.toHaveBeenCalled();
  });

  it("refuses a run that has ended", async () => {
    const runs = stub(DONE);
    expect(
      await runCommand("run.cancel", { run: "r-check" }, as("omar@acme.com", runs)),
    ).toMatchObject({
      ok: false,
      error: {
        code: "invalid_input",
        message:
          "That run of source_check has already ended (succeeded), so there is nothing to cancel.",
      },
    });
    expect(runs.cancel).not.toHaveBeenCalled();
  });
});

describe("a run that comes back queued", () => {
  it("says why it waits, from load.start", async () => {
    const loads = {
      list: vi
        .fn<LoadRunner["list"]>()
        .mockResolvedValue([
          {
            name: "orders",
            title: "Orders",
            location: "shop",
            dataset: "orders",
            settings: [],
            schedules: [],
          },
        ]),
      start: vi.fn<LoadRunner["start"]>().mockResolvedValue({ id: "r-check", status: "queued" }),
      switchSchedule: vi.fn<LoadRunner["switchSchedule"]>(),
      reload: vi.fn<LoadRunner["reload"]>(),
      locations: vi.fn<LoadRunner["locations"]>(),
    };
    const context = { ...as("omar@acme.com", stub()), loads };
    expect(await runCommand("load.start", { load: "orders" }, context)).toEqual({
      ok: true,
      result: { run: { id: "r-check", status: "queued", waiting: WAITING } },
    });
  });
});
