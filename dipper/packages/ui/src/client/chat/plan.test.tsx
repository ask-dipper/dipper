import type { Plan, PlanStatus } from "@dipper/agent/browser";
import type { OneRun } from "@dipper/core/browser";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, mock } from "bun:test";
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

function loading(status: PlanStatus): Plan {
  return {
    title: "Check the orders",
    steps: [
      { text: "Connect the store", status: "done" },
      { text: "Load the orders", run: "run-1", status },
      { text: "Check the rows", status: "pending" },
    ],
  };
}

function readRun(status: OneRun["status"]) {
  return mock(async (id: string): Promise<OneRun> =>
    Promise.resolve({ id, status, job: "orders", queuedAt: "2026-11-18T14:19:30.000Z" }),
  );
}

describe("run status across plan updates", () => {
  it("counts a running step as done when its run succeeds before the next update", async () => {
    const read = readRun("succeeded");
    render(<PlanCard plan={loading("running")} getRun={read} />);
    expect(await screen.findByText("2 of 3 done")).toBeDefined();
    expect(read).toHaveBeenCalledWith("run-1");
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
