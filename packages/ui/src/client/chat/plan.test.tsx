// The agent's plan in the chat (concept/chat.md#plans): each step's state in words as well as an
// icon, a run's own state in place of the plan's word, and one line once every step is done.
import type { OneRun } from "@dipper/core/browser";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "bun:test";
import { fakeTimers, restoreClock, currentClock } from "../../../../../scripts/test/clock.ts";
import { ApiError } from "../api.ts";
import { PlanCard } from "./plan.tsx";
import type { GetRun } from "./use-runs.ts";
import type { Plan } from "@dipper/agent/browser";

beforeEach(() => {
  fakeTimers({ shouldAdvanceTime: true });
});

afterEach(() => {
  cleanup();
  restoreClock();
});

/** How long the card waits before it reads a run that still goes again. */
const EVERY_MS = 5000;

const PLAN: Plan = {
  title: "Bring in your Klaviyo data",
  steps: [
    { text: "Connect to Klaviyo", status: "done" },
    { text: "Load a week of emails to test", status: "running", run: "run-1", queued: true },
    { text: "Enter your key", status: "waiting" },
    { text: "Build the emails table", status: "pending" },
  ],
};

const run = (status: OneRun["status"], id = "run-1"): OneRun => ({
  id,
  job: "klaviyo_check",
  status,
  queuedAt: "2026-11-18T14:19:30.000Z",
});

const states = (): (string | undefined)[] =>
  screen.getAllByRole("listitem").map((item) => item.dataset["status"]);

it("lists every step with its state, and counts the ones done", async () => {
  const getRun = vi.fn(async () => Promise.resolve(run("queued")));
  render(<PlanCard plan={PLAN} getRun={getRun} />);
  expect(screen.getByRole("region", { name: "Plan: Bring in your Klaviyo data" })).toBeTruthy();
  expect(screen.getByText("1 of 4 done")).toBeTruthy();
  expect(states()).toEqual(["done", "running", "waiting", "pending"]);
  expect(screen.getByText("Waiting on you")).toBeTruthy();
  expect(await screen.findByText("Waiting its turn")).toBeTruthy();
  expect(getRun).toHaveBeenCalledWith("run-1");
});

it("shows a run's own state in place of what the plan said", async () => {
  render(<PlanCard plan={PLAN} getRun={async () => Promise.resolve(run("failed"))} />);
  await waitFor(() => {
    expect(states()).toEqual(["done", "failed", "waiting", "pending"]);
  });
  expect(screen.getByText("Didn't work")).toBeTruthy();
});

it("keeps what the plan says when the run can't be read, and stops reading it", async () => {
  const notSetUp = new ApiError("Dagster isn't set up.", { code: "not_set_up" });
  const getRun = vi.fn(async () => Promise.reject(notSetUp));
  render(<PlanCard plan={PLAN} getRun={getRun} />);
  await waitFor(() => {
    expect(getRun).toHaveBeenCalled();
  });
  await currentClock().tickAsync(EVERY_MS * 3);
  expect(getRun).toHaveBeenCalledTimes(1);
  expect(states()).toEqual(["done", "running", "waiting", "pending"]);
});

it("keeps following a run after a read fails on the way, until it ends", async () => {
  const getRun = vi
    .fn<GetRun>()
    .mockResolvedValueOnce(run("running"))
    .mockRejectedValueOnce(new ApiError("Can't reach Dipper's server."))
    .mockResolvedValue(run("succeeded"));
  render(<PlanCard plan={PLAN} getRun={getRun} />);
  await waitFor(() => {
    expect(getRun).toHaveBeenCalledTimes(1);
  });
  await currentClock().tickAsync(EVERY_MS);
  expect(getRun).toHaveBeenCalledTimes(2);
  await currentClock().tickAsync(EVERY_MS);
  await waitFor(() => {
    expect(states()).toEqual(["done", "done", "waiting", "pending"]);
  });
  await currentClock().tickAsync(EVERY_MS * 3);
  expect(getRun).toHaveBeenCalledTimes(3);
});

it("shows each run it can read when another can't be read", async () => {
  const steps: Plan["steps"] = [
    { text: "Load a week of emails to test", status: "running", run: "run-1" },
    { text: "Load a week of orders to test", status: "running", run: "run-2" },
  ];
  const getRun = vi.fn(async (id: string) =>
    id === "run-2"
      ? Promise.reject(new ApiError("Dagster has no run run-2.", { code: "not_found" }))
      : Promise.resolve(run("failed", id)),
  );
  render(<PlanCard plan={{ title: PLAN.title, steps }} getRun={getRun} />);
  await waitFor(() => {
    expect(states()).toEqual(["failed", "running"]);
  });
});

it("reads no run for a plan whose runs have ended", () => {
  const getRun = vi.fn(async () => Promise.resolve(run("succeeded")));
  const steps = PLAN.steps.map((step) => ({ ...step, status: "done" as const }));
  render(<PlanCard plan={{ ...PLAN, steps }} getRun={getRun} />);
  expect(getRun).not.toHaveBeenCalled();
});

it("folds to one line once every step is done, and opens to the steps", async () => {
  const steps: Plan["steps"] = [
    { text: "Connect to Klaviyo", status: "done" },
    { text: "Load a week of emails to test", status: "running", run: "run-1" },
    { text: "Build the emails table", status: "done" },
  ];
  render(
    <PlanCard
      plan={{ title: PLAN.title, steps }}
      getRun={async () => Promise.resolve(run("succeeded"))}
    />,
  );
  const line = await screen.findByRole("button", {
    name: "Bring in your Klaviyo data · all 3 steps done",
  });
  expect(screen.queryAllByRole("listitem")).toEqual([]);
  fireEvent.click(line);
  expect(states()).toEqual(["done", "done", "done"]);
});
