import type { Plan, PlanStatus } from "@dipper/agent/browser";
import type { OneRun } from "@dipper/core/browser";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, jest, mock } from "bun:test";
import { ApiError } from "../api.ts";
import { DockedPlan, PlanCard } from "./plan.tsx";

const getRun = async () => Promise.reject(new Error("no runs expected"));

const DONE: Plan = {
  title: "Earlier job",
  steps: [
    { text: "Step one", status: "done" },
    { text: "Step two", status: "done" },
    { text: "Step three", status: "done" },
  ],
};

function loading(status: PlanStatus, queued = false): Plan {
  return {
    title: "Check the orders",
    steps: [
      { text: "Connect the store", status: "done" },
      { text: "Load the orders", run: "run-1", status, queued },
      { text: "Check the rows", status: "pending" },
    ],
  };
}

function run(status: OneRun["status"], id = "run-1"): OneRun {
  return { id, status, job: "orders", queuedAt: "2026-11-18T14:19:30.000Z" };
}

function readRun(status: OneRun["status"]) {
  return mock(async (id: string) => Promise.resolve(run(status, id)));
}

async function report(poll: PromiseWithResolvers<OneRun>, status: OneRun["status"]) {
  await act(async () => {
    poll.resolve(run(status));
    await poll.promise;
  });
}

describe("run status across plan updates", () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it("retries a temporary error until the plan stops following the run", async () => {
    jest.useFakeTimers();
    const read = readRun("running").mockRejectedValueOnce(new ApiError("Offline"));
    const card = (status: PlanStatus) => <PlanCard plan={loading(status)} getRun={read} />;
    const { rerender } = render(card("running"));
    await act(async () => Promise.resolve());
    expect(read).toHaveBeenCalledTimes(1);
    await act(async () => {
      jest.advanceTimersByTime(5000);
      await Promise.resolve();
    });
    expect(read).toHaveBeenCalledTimes(2);
    rerender(card("done"));
    jest.advanceTimersByTime(5000);
    expect(read).toHaveBeenCalledTimes(2);
    expect(screen.getByText("2 of 3 done")).toBeDefined();
  });

  it.each(["before", "after"])(
    "ignores a queue reading returned %s a newer plan says the run started",
    async (when) => {
      const earlier = Promise.withResolvers<OneRun>();
      const latest = Promise.withResolvers<OneRun>();
      const read = mock(async () => latest.promise).mockReturnValueOnce(earlier.promise);
      const chip = (plan: Plan) => (
        <DockedPlan plan={plan} getRun={read} onDismiss={() => undefined} />
      );
      const queued = loading("running", true);
      queued.steps.push({ text: "Load line items", status: "running", run: "run-1", queued: true });
      const { rerender } = render(chip(queued));
      expect(screen.getByText(/Waiting its turn/)).toBeDefined();
      expect(read).toHaveBeenCalledTimes(1);
      if (when === "before") {
        await report(earlier, "queued");
      }
      rerender(chip(loading("running")));
      if (when === "after") {
        await report(earlier, "queued");
      }
      expect(screen.queryByText(/Waiting its turn/)).toBeNull();
      rerender(chip(loading("running")));
      await report(latest, "succeeded");
      expect(screen.getByText("2 of 3 done")).toBeDefined();
      expect(read).toHaveBeenCalledTimes(2);
    },
  );

  it("drops an old cancellation note when the plan reports a failure", async () => {
    const read = readRun("canceled");
    const { rerender } = render(<PlanCard plan={loading("running")} getRun={read} />);
    expect(await screen.findByText("Canceled")).toBeDefined();
    rerender(<PlanCard plan={loading("failed")} getRun={read} />);
    expect(screen.queryByText("Canceled")).toBeNull();
    expect(screen.getByText("Didn't work")).toBeDefined();
  });
});

describe("DockedPlan", () => {
  it("offers moving a finished plan back to the transcript from the collapsed chip", () => {
    const onDismiss = mock(() => undefined);
    render(<DockedPlan plan={DONE} getRun={getRun} onDismiss={onDismiss} />);

    fireEvent.click(screen.getByRole("button", { name: "Move plan to transcript" }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
