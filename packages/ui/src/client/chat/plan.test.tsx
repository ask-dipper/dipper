import type { Plan } from "@dipper/agent/browser";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "bun:test";
import { DockedPlan } from "./plan.tsx";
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

const DONE: Plan = {
  title: "Earlier job",
  steps: [
    { text: "Step one", status: "done" },
    { text: "Step two", status: "done" },
    { text: "Step three", status: "done" },
  ],
};

describe("splitActivePlan", () => {
  it("pulls the newest unfinished plan out of the transcript rows", () => {
    const rows: Row[] = [
      { kind: "plan", callId: "c1", plan: DONE },
      { kind: "answer", text: "Finished earlier.", streaming: false },
      { kind: "plan", callId: "c2", plan: ACTIVE },
      { kind: "answer", text: "Working on Atlanta.", streaming: false },
    ];

    const split = splitActivePlan(rows);
    expect(split.activePlan).toEqual(ACTIVE);
    expect(split.rows).toHaveLength(3);
    expect(split.rows.some((row) => row.kind === "plan" && row.callId === "c1")).toBe(true);
    expect(split.rows.some((row) => row.kind === "plan" && row.callId === "c2")).toBe(false);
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
});

describe("DockedPlan", () => {
  it("starts as a compact chip, expands in place, and collapses back down", () => {
    render(<DockedPlan plan={ACTIVE} getRun={getRun} />);

    const expand = screen.getByRole("button", { name: `Expand plan: ${ACTIVE.title}` });
    expect(expand.getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByText("Reproduce the mapped average")).toBeTruthy();
    expect(screen.getByText("1/3")).toBeTruthy();

    fireEvent.click(expand);

    expect(screen.queryByRole("button", { name: `Expand plan: ${ACTIVE.title}` })).toBeNull();
    const collapse = screen.getByRole("button", { name: `Collapse plan: ${ACTIVE.title}` });
    expect(collapse.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("1 of 3 done")).toBeTruthy();
    expect(screen.getByText("Break down which orders account for the gap")).toBeTruthy();

    fireEvent.click(collapse);

    expect(screen.queryByRole("button", { name: `Collapse plan: ${ACTIVE.title}` })).toBeNull();
    expect(screen.getByRole("button", { name: `Expand plan: ${ACTIVE.title}` })).toBeTruthy();
  });

  it("lets the person dismiss a finished plan", () => {
    render(<DockedPlan plan={DONE} getRun={getRun} />);

    const dismiss = screen.getByRole("button", { name: "Dismiss completed plan" });
    fireEvent.click(dismiss);

    expect(screen.queryByRole("button", { name: `Expand plan: ${DONE.title}` })).toBeNull();
  });
});
