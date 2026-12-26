import type { Plan, PlanStatus } from "@dipper/agent/browser";
import type { OneRun } from "@dipper/core/browser";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, jest, mock } from "bun:test";
import { ApiError } from "../api.ts";
import { DockedPlan, PlanCard } from "./plan.tsx";
import { splitActivePlan, type Row } from "./rows.ts";

const getRun = async () => Promise.reject(new Error("no runs expected"));

const ACTIVE: Plan = {
  title: "Explain Atlanta's orders per resident",
  steps: [
    { text: "Check the published map", status: "done" },
    { text: "Reproduce the mapped average", status: "running" },
    { text: "Break down which orders account for the gap", status: "pending" },
  ],
};

const WAITING: Plan = {
  title: "Bring in Klaviyo data",
  steps: [
    { text: "Read how Klaviyo shares its data", status: "done" },
    { text: "Connect to Klaviyo with your key", status: "waiting" },
    { text: "Load a week of emails", status: "pending" },
  ],
};

const FAILED: Plan = {
  ...WAITING,
  steps: WAITING.steps.map((step) =>
    step.status === "waiting" ? { ...step, status: "failed" } : step,
  ),
};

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

  it("counts a running step as done when its run succeeds before the next update", async () => {
    const read = readRun("succeeded");
    render(<PlanCard plan={loading("running")} getRun={read} />);
    expect(await screen.findByText("2 of 3 done")).toBeDefined();
    expect(read).toHaveBeenCalledWith("run-1");
  });

  it("keeps a finished run visible while reading another run added to the plan", async () => {
    const next = Promise.withResolvers<OneRun>();
    const first = Promise.withResolvers<OneRun>();
    const read = mock(async (id: string) =>
      id === "run-1" ? first.promise : next.promise,
    ).mockResolvedValueOnce(run("succeeded"));
    const { rerender } = render(<PlanCard plan={loading("running")} getRun={read} />);
    expect(await screen.findByText("2 of 3 done")).toBeDefined();
    const plan = loading("running");
    plan.steps[2] = { text: "Check the rows", status: "running", run: "run-2" };
    rerender(<PlanCard plan={plan} getRun={read} />);
    expect(screen.getByText("2 of 3 done")).toBeDefined();
    await act(async () => {
      next.resolve(run("running", "run-2"));
      await next.promise;
    });
    expect(screen.getByText("2 of 3 done")).toBeDefined();
  });

  it("polls a shared run once and only updates the steps still in progress", async () => {
    const read = readRun("queued");
    const card = (status: PlanStatus) => {
      const plan = loading(status);
      plan.steps.push({ text: "Load the line items", run: "run-1", status: "running" });
      return <PlanCard plan={plan} getRun={read} />;
    };
    const { rerender } = render(card("running"));
    expect(await screen.findAllByText("Waiting its turn")).toHaveLength(2);
    rerender(card("done"));
    expect(screen.getByText("2 of 4 done")).toBeDefined();
    expect(screen.getAllByText("Waiting its turn")).toHaveLength(1);
    expect(read).toHaveBeenCalledTimes(1);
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

  it("shows a completed step and its successor after the last poll saw a queued run", async () => {
    const read = readRun("queued");
    const chip = (status: PlanStatus) => (
      <DockedPlan plan={loading(status)} getRun={read} onDismiss={() => undefined} />
    );
    const { rerender } = render(chip("running"));
    expect(await screen.findByText(/Waiting its turn/)).toBeDefined();
    rerender(chip("done"));
    const toggle = screen.getByRole("button", { expanded: false });
    expect(toggle.textContent).toContain("2 of 3 done");
    expect(toggle.textContent).toContain("Check the rows");
    expect(screen.queryByText(/Waiting its turn/)).toBeNull();
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("does not reuse a poll from before the plan learned the run was queued", async () => {
    const pending = Promise.withResolvers<OneRun>();
    const read = readRun("queued");
    const card = (queued: boolean) => <PlanCard plan={loading("running", queued)} getRun={read} />;
    const { rerender } = render(card(false));
    expect(await screen.findByText("Waiting its turn")).toBeDefined();
    read.mockReturnValue(pending.promise);
    rerender(card(true));
    rerender(card(false));
    expect(screen.queryByText("Waiting its turn")).toBeNull();
    await report(pending, "succeeded");
    expect(screen.getByText("2 of 3 done")).toBeDefined();
  });

  it("keeps a newer result when an earlier poll saw a failure", async () => {
    const read = readRun("failed");
    const { rerender } = render(<PlanCard plan={loading("running")} getRun={read} />);
    expect(await screen.findByText("Didn't work")).toBeDefined();
    rerender(<PlanCard plan={loading("done")} getRun={read} />);
    expect(screen.getByText("2 of 3 done")).toBeDefined();
    expect(screen.queryByText("Didn't work")).toBeNull();
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("drops an old cancellation note when the plan reports a failure", async () => {
    const read = readRun("canceled");
    const { rerender } = render(<PlanCard plan={loading("running")} getRun={read} />);
    expect(await screen.findByText("Canceled")).toBeDefined();
    rerender(<PlanCard plan={loading("failed")} getRun={read} />);
    expect(screen.queryByText("Canceled")).toBeNull();
    expect(screen.getByText("Didn't work")).toBeDefined();
  });
});

describe("splitActivePlan", () => {
  it("pulls the newest unfinished plan out of the current reply", () => {
    const rows: Row[] = [
      { kind: "plan", callId: "c1", plan: DONE },
      { kind: "answer", text: "Finished earlier.", streaming: false },
      { kind: "plan", callId: "c2", plan: ACTIVE },
      { kind: "answer", text: "Working on Atlanta.", streaming: false },
    ];

    const split = splitActivePlan(rows);
    expect(split.activePlan?.plan).toEqual(ACTIVE);
    expect(split.activePlan?.key).toBe("plan-1");
    expect(split.rows).toHaveLength(3);
    expect(split.rows.some((row) => row.kind === "plan" && row.callId === "c1")).toBe(true);
    expect(split.rows.some((row) => row.kind === "plan" && row.callId === "c2")).toBe(false);
  });

  it("leaves a stalled or abandoned plan in the transcript once the person writes again", () => {
    const rows: Row[] = [
      { kind: "plan", callId: "c1", plan: FAILED },
      { kind: "answer", text: "That failed.", streaming: false },
      { kind: "person", text: "Never mind, show total revenue." },
    ];

    const split = splitActivePlan(rows);
    expect(split.activePlan).toBeUndefined();
    expect(split.rows).toHaveLength(3);
  });

  it("keeps a dismissed plan inline in the transcript", () => {
    const rows: Row[] = [{ kind: "plan", callId: "c1", plan: ACTIVE }];

    const split = splitActivePlan(rows, "plan-0");
    expect(split.activePlan).toBeUndefined();
    expect(split.rows).toHaveLength(1);
    expect(split.rows[0]).toEqual(rows[0]);
  });

  it("leaves all rows in place when every plan is finished", () => {
    const rows: Row[] = [
      { kind: "plan", callId: "c1", plan: DONE },
      { kind: "answer", text: "All set.", streaming: false },
    ];

    const split = splitActivePlan(rows);
    expect(split.activePlan).toBeUndefined();
    expect(split.rows).toHaveLength(2);
  });

  it("gives distinct keys to later plans even when titles match", () => {
    const sameTitleDone: Plan = { ...DONE, title: ACTIVE.title };
    const first = splitActivePlan([{ kind: "plan", callId: "c1", plan: ACTIVE }]);
    const second = splitActivePlan([
      { kind: "plan", callId: "c1", plan: sameTitleDone },
      { kind: "person", text: "Run it again." },
      { kind: "plan", callId: "c2", plan: ACTIVE },
    ]);

    expect(first.activePlan?.key).toBe("plan-0");
    expect(second.activePlan?.key).toBe("plan-1");
  });
});

describe("DockedPlan", () => {
  it("starts as a compact chip, expands in place, and collapses back down", () => {
    const onDismiss = mock(() => undefined);
    render(<DockedPlan plan={ACTIVE} getRun={getRun} onDismiss={onDismiss} />);

    const toggle = screen.getByRole("button", { expanded: false });
    expect(toggle.textContent).toContain("Reproduce the mapped average");
    expect(toggle.textContent).toContain("1 of 3 done");

    fireEvent.click(toggle);

    const collapse = screen.getByRole("button", { expanded: true });
    expect(collapse.textContent).toContain(ACTIVE.title);
    expect(collapse.textContent).toContain("1 of 3 done");
    expect(screen.getByText("Break down which orders account for the gap")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Move plan to transcript" }));
    expect(onDismiss).toHaveBeenCalledTimes(1);

    fireEvent.click(collapse);
    expect(screen.getByRole("button", { expanded: false })).toBeTruthy();
  });

  it("states waiting and failed status in words on the collapsed chip", () => {
    const { rerender } = render(
      <DockedPlan plan={WAITING} getRun={getRun} onDismiss={() => undefined} />,
    );
    expect(screen.getByRole("button", { expanded: false }).textContent).toContain("Waiting on you");

    rerender(<DockedPlan plan={FAILED} getRun={getRun} onDismiss={() => undefined} />);
    expect(screen.getByRole("button", { expanded: false }).textContent).toContain("Didn't work");
  });

  it("offers moving a finished plan back to the transcript from the collapsed chip", () => {
    const onDismiss = mock(() => undefined);
    render(<DockedPlan plan={DONE} getRun={getRun} onDismiss={onDismiss} />);

    fireEvent.click(screen.getByRole("button", { name: "Move plan to transcript" }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
