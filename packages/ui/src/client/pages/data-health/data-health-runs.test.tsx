// The Data health page's Runs card: the timeline, a run's details, and Cancel.
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "bun:test";
import { eventually } from "../../../../../../scripts/test/eventually.ts";
import { withinHistory } from "@dipper/core/browser";
import { ApiError, type Api } from "../../api.ts";
import { reportWrote } from "../../data/change-signal.ts";
import { fakeApi, CALENDAR } from "../../../../test/client/fake-api.ts";
import { ACME_FRESHNESS, ACME_LOADS, HEALTH_NOW } from "../../../../stories/sample-health.ts";
import { ACME_RUNS, getSampleRun, MANY_HISTORY_BATCHES } from "../../../../stories/sample-runs.ts";
import { DataHealthPage } from "./data-health.tsx";
import { RANGES } from "./timeline-model.ts";

const draw = (commands: Partial<Api> = {}, runsLoads = false) =>
  render(
    <DataHealthPage
      api={fakeApi({
        listFreshness: async () => Promise.resolve(ACME_FRESHNESS),
        listLoads: async () => Promise.resolve(ACME_LOADS),
        calendar: async () => Promise.resolve(CALENDAR),
        ...commands,
      })}
      runsLoads={runsLoads}
      now={HEALTH_NOW}
    />,
  );
// The page keeps the range picked, which no test should hand the next.
afterEach(() => {
  window.localStorage.clear();
});

const loads = () => within(screen.getByRole("region", { name: "Loads" }));

const runs = () => within(screen.getByRole("region", { name: "Runs" }));
const withRuns = (commands: Partial<Api> = {}, runsLoads = false) =>
  draw(
    { runHistory: async () => Promise.resolve(ACME_RUNS), getRun: getSampleRun, ...commands },
    runsLoads,
  );

test("shows no Runs card where the stack has no Dagster", async () => {
  draw();
  await loads().findAllByRole("row");
  expect(screen.queryByRole("region", { name: "Runs" })).toBeNull();
});

test("gives each job that ran a lane by its name for people, the loads first", async () => {
  withRuns();
  const table = await runs().findByRole("table", { name: "Runs by job" });
  expect(
    within(table)
      .getAllByRole("rowheader")
      .map((lane) => lane.textContent),
  ).toEqual([
    "Shopify orders",
    "Shopify products",
    "Shopify sessions",
    "Build models",
    "Shopify Orders History",
  ]);
});

test("draws each run as a bar that says how it went, when, and how long it took", async () => {
  withRuns();
  expect(
    await runs().findByRole("button", { name: "Shopify products, Failed, 1:30 AM, 1 min 10 sec" }),
  ).toBeDefined();
  expect(
    runs().getByRole("button", { name: "Shopify orders, Succeeded, 9:07 AM, 39 sec" }),
  ).toBeDefined();
  expect(
    runs().getByRole("button", { name: "Shopify sessions, Running, 9:19 AM, 1 min" }),
  ).toBeDefined();
  expect(
    runs().getByRole("button", { name: "Build models, Waiting in the queue, 9:19 AM, 30 sec" }),
  ).toBeDefined();
  expect(runs().getByRole("img", { name: "Shopify orders, next run 10:07 AM" })).toBeDefined();
});

test("says in words what is running and why a queued run waits", async () => {
  withRuns();
  const now = within(await runs().findByRole("list", { name: "In flight now" }));
  expect(now.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
    "Shopify sessions is running, 1 min so far.",
    "Build models is queued. Only one run goes at a time here, and 1 run is ahead of it.",
  ]);
});

test("groups active batches by history load without hiding regular runs or batch details", async () => {
  withRuns({
    runHistory: async () =>
      Promise.resolve({
        ...MANY_HISTORY_BATCHES,
        runs: [
          {
            id: "another-batch",
            job: "shopify_orders_dlt_load",
            status: "queued",
            backfill: true,
            backfillId: "later-orders",
            queuedAt: "2026-11-18T14:19:00.000Z",
          },
          ...MANY_HISTORY_BATCHES.runs,
        ],
      }),
  });
  const active = within(await runs().findByRole("list", { name: "In flight now" }));
  const group = active.getByRole("button", {
    name: "Shopify orders history 1 running · 200 queued",
  });
  const range = /2022-10-01.*2022-10-07/u;
  expect(active.getByRole("button", { name: "Shopify orders history 1 queued" })).toBeDefined();
  expect(active.getByText("Build models")).toBeDefined();
  expect(active.queryByRole("list", { name: "Shopify orders history batches" })).toBeNull();

  fireEvent.click(group);
  const batches = within(active.getByRole("list", { name: "Shopify orders history batches" }));
  expect(batches.getAllByRole("button")).toHaveLength(201);
  const batch = batches.getByRole("button", { name: range });
  batch.focus();
  fireEvent.click(batch);
  const dialog = await screen.findByRole("dialog", { name: "Shopify orders run" });
  expect(within(dialog).getByText("Running")).toBeDefined();
  expect(within(dialog).getByText(range)).toBeDefined();

  fireEvent.keyDown(dialog, { key: "Escape" });
  await eventually(() => {
    expect(screen.queryByRole("dialog", { name: "Shopify orders run" })).toBeNull();
    expect(document.activeElement).toBe(batch);
  });
});

test("opens a failed run's details with Dagster's reason", async () => {
  withRuns();
  fireEvent.click(
    await runs().findByRole("button", { name: "Shopify products, Failed, 1:30 AM, 1 min 10 sec" }),
  );
  const details = within(await screen.findByRole("dialog", { name: "Shopify products run" }));
  expect(details.getByText("Failed")).toBeDefined();
  expect(details.getByText("Keep up to date schedule")).toBeDefined();
  expect(
    await details.findByText("Shopify answered 429 Too Many Requests three times in a row."),
  ).toBeDefined();
  expect(details.queryByRole("button", { name: /Cancel/u })).toBeNull();
});

test("shows why the run's failure details could not be read, and lets someone retry", async () => {
  const getRun = vi
    .fn(getSampleRun)
    .mockRejectedValueOnce(new ApiError("Dagster is not responding."));
  withRuns({ getRun });
  fireEvent.click(await runs().findByRole("button", { name: /Shopify products, Failed/u }));
  const details = within(await screen.findByRole("dialog", { name: "Shopify products run" }));
  expect(await details.findByText(/Dagster is not responding\./u)).toBeDefined();
  fireEvent.click(details.getByRole("button", { name: "Try again" }));
  expect(await details.findByText(/Too Many Requests/)).toBeDefined();
});

test("closes the run details when its bar disappears in a poll", async () => {
  const runHistory = vi.fn<Api["runHistory"]>().mockResolvedValue(ACME_RUNS);
  withRuns({ runHistory });
  fireEvent.click(await runs().findByRole("button", { name: /Shopify products, Failed/u }));
  expect(await screen.findByRole("dialog", { name: "Shopify products run" })).toBeDefined();
  runHistory.mockResolvedValue({
    ...ACME_RUNS,
    runs: ACME_RUNS.runs.filter(({ job }) => !job.includes("products")),
  });
  act(reportWrote);
  await eventually(() => {
    expect(runs().queryByRole("button", { name: /Shopify products, Failed/u })).toBeNull();
    expect(screen.queryByRole("dialog", { name: "Shopify products run" })).toBeNull();
  });
});

test("lets an admin or a developer cancel a run in flight, once they confirm, and reads the runs again", async () => {
  const cancelRun = vi.fn(async (id: string) => getSampleRun(id));
  const runHistory = vi.fn(async () => Promise.resolve(ACME_RUNS));
  withRuns({ cancelRun, runHistory }, true);
  fireEvent.click(
    await runs().findByRole("button", { name: "Shopify sessions, Running, 9:19 AM, 1 min" }),
  );
  const details = within(await screen.findByRole("dialog", { name: "Shopify sessions run" }));
  expect(details.getByText("maya@acme.com")).toBeDefined();
  fireEvent.click(details.getByRole("button", { name: "Cancel this run…" }));
  expect(cancelRun).not.toHaveBeenCalled();
  expect(details.getByText("It stops where it is.")).toBeDefined();
  fireEvent.click(details.getByRole("button", { name: "Cancel run" }));
  await eventually(() => {
    expect(runHistory).toHaveBeenCalledTimes(2);
  });
  expect(cancelRun).toHaveBeenCalledWith("r-3");
});

test("gives no Cancel to someone who may not cancel runs", async () => {
  withRuns();
  fireEvent.click(
    await runs().findByRole("button", { name: "Shopify sessions, Running, 9:19 AM, 1 min" }),
  );
  const details = within(await screen.findByRole("dialog", { name: "Shopify sessions run" }));
  expect(details.queryByRole("button", { name: /Cancel/u })).toBeNull();
});

test("reads the runs of the range the person picks", async () => {
  const runHistory = vi.fn(async () => Promise.resolve(ACME_RUNS));
  withRuns({ runHistory });
  await runs().findByRole("table");
  expect(runHistory).toHaveBeenLastCalledWith("2026-11-17T14:20:00.000Z", expect.any(AbortSignal));
  fireEvent.click(runs().getByRole("radio", { name: "6 hours" }));
  await eventually(() => {
    expect(runHistory).toHaveBeenLastCalledWith(
      "2026-11-18T08:20:00.000Z",
      expect.any(AbortSignal),
    );
  });
  expect(await runs().findByText(/Every run of the last 6 hours/u)).toBeDefined();
  fireEvent.click(runs().getByRole("radio", { name: "3 hours" }));
  await eventually(() => {
    expect(runHistory).toHaveBeenLastCalledWith(
      "2026-11-18T11:20:00.000Z",
      expect.any(AbortSignal),
    );
  });
  expect(await runs().findByText(/Every run of the last 3 hours/u)).toBeDefined();
});

test("asks for no range run.history refuses, even when the answer takes a while", async () => {
  const asked: string[] = [];
  withRuns({
    runHistory: async (since) => {
      asked.push(since);
      return Promise.resolve(ACME_RUNS);
    },
  });
  await runs().findByRole("table");
  const slow = HEALTH_NOW.getTime() + 30_000;
  for (const range of RANGES) {
    fireEvent.click(runs().getByRole("radio", { name: range.word }));
    await runs().findByText(new RegExp(`Every run of the last ${range.word}`, "u"));
  }
  const refused = asked.filter((since) => !withinHistory(new Date(since).getTime(), slow));
  expect(asked.length).toBeGreaterThanOrEqual(RANGES.length);
  expect(refused).toEqual([]);
});

test("zooms to the last hour and keeps that choice for the next visit", async () => {
  const runHistory = vi.fn(async () => Promise.resolve(ACME_RUNS));
  const first = withRuns({ runHistory });
  fireEvent.click(await runs().findByRole("radio", { name: "1 hour" }));
  await eventually(() => {
    expect(runHistory).toHaveBeenLastCalledWith(
      "2026-11-18T13:20:00.000Z",
      expect.any(AbortSignal),
    );
  });
  const timeline = within(await runs().findByRole("table", { name: "Runs by job" }));
  expect(timeline.getByText("8:40")).toBeDefined();
  expect(timeline.getByText("8:50")).toBeDefined();
  expect(timeline.queryByRole("button", { name: /Shopify products, Failed/u })).toBeNull();
  expect(
    timeline.getByRole("button", { name: /Shopify orders, Succeeded, 9:07 AM/u }),
  ).toBeDefined();
  first.unmount();
  withRuns({ runHistory });
  expect(await runs().findByText(/Every run of the last 1 hour/u)).toBeDefined();
  expect(runs().getByRole("radio", { name: "1 hour", checked: true })).toBeDefined();
});

test("says so when nothing ran", async () => {
  withRuns({
    runHistory: async () => Promise.resolve({ runs: [], truncated: false }),
    listLoads: async () => Promise.resolve({ loads: [] }),
  });
  expect(await runs().findByText("Nothing ran in the last 24 hours.")).toBeDefined();
});
