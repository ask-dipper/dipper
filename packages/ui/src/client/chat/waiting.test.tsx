// The line the chat ends on while Dipper waits on a run the agent started
// (concept/chat.md#a-followed-run): each run by name with how it stands, and nothing once they end.
import type { HistoryLoad, LoadHistory, OneRun } from "@dipper/core/browser";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "bun:test";
import { fakeTimers, restoreClock } from "../../../../../scripts/test/clock.ts";
import { WaitingLine, WaitingMark } from "./waiting.tsx";

beforeEach(() => {
  fakeTimers({ shouldAdvanceTime: true, now: new Date("2026-11-18T14:20:00.000Z") });
});

afterEach(() => {
  cleanup();
  restoreClock();
});

const RUN = [{ kind: "run" as const, id: "run-1" }];

const run = (fields: Partial<OneRun>): OneRun => ({
  id: "run-1",
  job: "shopify_orders",
  status: "running",
  queuedAt: "2026-11-18T14:00:00.000Z",
  ...fields,
});

const never = async (): Promise<never> => Promise.reject(new Error("Not expected."));

function show(getRun: (id: string) => Promise<OneRun>, onEnded = vi.fn()) {
  render(<WaitingLine runs={RUN} api={{ getRun, loadHistory: never }} onEnded={onEnded} />);
  return onEnded;
}

it("names a queued run and about when it starts", async () => {
  show(async () =>
    Promise.resolve(
      run({ status: "queued", about: "check of dbt model fct_orders", waiting: waitingFor(180) }),
    ),
  );
  expect(await screen.findByText("Check of dbt model fct_orders")).toBeTruthy();
  expect(screen.getByText("Waiting its turn, starts in about 3 min")).toBeTruthy();
});

it("says only that a queued run waits its turn when Dagster can't guess", async () => {
  show(async () => Promise.resolve(run({ status: "queued" })));
  expect(await screen.findByText("Waiting its turn")).toBeTruthy();
  expect(screen.getByText("Run of Shopify Orders")).toBeTruthy();
});

it("says how long a running run has run, against how long it usually takes", async () => {
  show(async () =>
    Promise.resolve(run({ startedAt: "2026-11-18T14:16:00.000Z", usualSeconds: 720 })),
  );
  expect(await screen.findByText("Running for 4 min, usually about 12 min")).toBeTruthy();
});

it("leaves out how long it usually takes when its job never succeeded", async () => {
  show(async () => Promise.resolve(run({ startedAt: "2026-11-18T14:16:00.000Z" })));
  expect(await screen.findByText("Running for 4 min")).toBeTruthy();
});

it("names a source's removal from what the run is for", async () => {
  show(async () =>
    Promise.resolve(run({ job: "drop_source", about: "removal of source klaviyo" })),
  );
  expect(await screen.findByText("Removal of source klaviyo")).toBeTruthy();
});

it("names a run it can't read, without how it stands", async () => {
  const getRun = vi.fn(async () => Promise.reject(new Error("Dagster isn't set up.")));
  show(getRun);
  await waitFor(() => {
    expect(getRun).toHaveBeenCalled();
  });
  expect(screen.getByText("A run")).toBeTruthy();
  expect(screen.getByRole("status").textContent).toContain("Dipper picks up when it ends.");
  expect(screen.queryByText(/Running|Waiting its turn/u)).toBeNull();
});

const historyLoad = (fields: Partial<HistoryLoad>): HistoryLoad => ({
  id: "h-1",
  status: "running",
  from: "2026-08-01",
  to: "2026-10-29",
  days: 90,
  loaded: 12,
  failed: 0,
  canceled: 0,
  startedAt: "2026-11-18T13:00:00.000Z",
  ...fields,
});

function showHistory(loads: readonly HistoryLoad[], onEnded = vi.fn()) {
  const history: LoadHistory = { load: "shopify_orders", historyLoads: [...loads] };
  const loadHistory = vi.fn(async () => Promise.resolve(history));
  render(
    <WaitingLine
      runs={[{ kind: "history", id: "h-1", load: "shopify_orders" }]}
      api={{ getRun: never, loadHistory }}
      onEnded={onEnded}
    />,
  );
  return { loadHistory, onEnded };
}

it("counts the days a history load has loaded", async () => {
  const { loadHistory } = showHistory([historyLoad({})]);
  expect(await screen.findByText("12 of 90 days loaded")).toBeTruthy();
  expect(screen.getByText("History load of Shopify Orders")).toBeTruthy();
  expect(loadHistory).toHaveBeenCalledWith("shopify_orders");
});

it("names a history load it can't find, without how it stands", async () => {
  const { loadHistory } = showHistory([historyLoad({ id: "another" })]);
  await waitFor(() => {
    expect(loadHistory).toHaveBeenCalled();
  });
  expect(screen.getByText("History load of Shopify Orders")).toBeTruthy();
  expect(screen.queryByText(/days loaded/u)).toBeNull();
});

it("is a status that links to Data health", async () => {
  show(async () => Promise.resolve(run({ status: "queued" })));
  const line = await screen.findByRole("status");
  expect(line.textContent).toContain("Dipper picks up when it ends.");
  const link = screen.getByRole("link", { name: "See it in Data health" });
  expect(link.getAttribute("href")).toBe("/data-health");
});

it("goes once every run has ended, and asks for the conversation once", async () => {
  const onEnded = show(async () => Promise.resolve(run({ status: "failed" })));
  await waitFor(() => {
    expect(onEnded).toHaveBeenCalledTimes(1);
  });
  expect(screen.queryByRole("status")).toBeNull();
});

it("goes once a history load has ended", async () => {
  const { onEnded } = showHistory([historyLoad({ status: "succeeded" })]);
  await waitFor(() => {
    expect(onEnded).toHaveBeenCalledTimes(1);
  });
  expect(screen.queryByRole("status")).toBeNull();
});

it("marks a conversation waiting on a run, in words for a screen reader", () => {
  render(<WaitingMark />);
  expect(screen.getByText("Waiting on a run")).toBeTruthy();
});

function waitingFor(startsInSeconds: number): NonNullable<OneRun["waiting"]> {
  return { place: 1, why: "One run is ahead of it.", behind: [], startsInSeconds };
}
