import { describe, expect, it } from "bun:test";
import type { App, DatasetResult } from "@dipper/core/browser";
import { addStep, drawnAs, removeStep, showNext, toggleRead } from "./step-edits.ts";
import { stepsOf, withEveryStep } from "./steps.ts";

const NOTEBOOK: App = {
  id: "refunds",
  title: "Refunds",
  notebook: true,
  datasets: {
    raw: { source: "warehouse", sql: "select 1 as n" },
    total: { source: "derived", sql: "select sum(n) as total from raw" },
    clean: { source: "python", tables: { rows: "raw" }, code: "def run(rows):\n    return rows" },
  },
  layout: [
    { id: "answer", type: "markdown", text: "None.", at: { x: 0, y: 0, w: 12, h: 4 } },
    { id: "total_table", type: "table", dataset: "total", at: { x: 0, y: 4, w: 12, h: 16 } },
    { id: "clean_table", type: "table", dataset: "clean", at: { x: 0, y: 20, w: 12, h: 16 } },
  ],
};
const steps = stepsOf(withEveryStep(NOTEBOOK));
const { datasets = {} } = NOTEBOOK;

describe("adding a step", () => {
  it("declares and draws it before the step it goes above, reading the one above it", () => {
    expect(addStep("late", "derived", { steps, index: 3 }, datasets)).toMatchObject([
      {
        op: "dataset.add",
        name: "late",
        dataset: { source: "derived", sql: "select *\nfrom total" },
        before: "clean",
      },
      { op: "component.add", component: { type: "table", dataset: "late" }, at: { x: 0, y: 20 } },
    ]);
  });

  it("goes last under everything, with Python that takes the step above it", () => {
    const [added, shown] = addStep("model", "python", { steps, index: steps.length }, datasets);
    expect(added).toMatchObject({ dataset: { tables: { clean: "clean" } } });
    expect(added).not.toHaveProperty("before");
    expect(shown).toMatchObject({ at: { y: 36 } });
  });
});

it("shows a step only the page shows before text goes above it", () => {
  expect(showNext({ steps, index: 1 })).toMatchObject({
    op: "component.add",
    component: { type: "table", dataset: "raw" },
    at: { x: 0, y: 4 },
  });
  expect(showNext({ steps, index: 2 })).toBeUndefined();
});

it("removes a step with what shows it, but not a table only the page added", () => {
  const removed = steps.flatMap((step) => (step.kind === "data" ? [removeStep(step)] : []));
  expect(removed).toEqual([
    [{ op: "dataset.remove", name: "raw" }],
    [
      { op: "component.remove", id: "total_table" },
      { op: "dataset.remove", name: "total" },
    ],
    [
      { op: "component.remove", id: "clean_table" },
      { op: "dataset.remove", name: "clean" },
    ],
  ]);
});

it("gives Python another step, keeps the names its code uses, and never leaves it none", () => {
  const { clean } = datasets;
  if (clean === undefined) {
    throw new Error("No clean step");
  }
  expect(toggleRead("clean", clean, "total")).toMatchObject({
    set: { tables: { rows: "raw", total: "total" } },
  });
  expect(toggleRead("clean", clean, "raw")).toBeUndefined();
});

describe("drawnAs", () => {
  const column = (name: string, type: DatasetResult["columns"][number]["type"]) => ({
    name,
    title: name,
    type,
  });
  const columns = [column("outcome", "string"), column("day", "time"), column("n", "number")];

  it("puts the time along the bottom, else the first name, and numbers up the side", () => {
    expect(drawnAs("line", "raw", columns)).toMatchObject({ type: "line", x: "day", y: ["n"] });
    expect(
      drawnAs("bar", "raw", [column("outcome", "string"), column("n", "number")]),
    ).toMatchObject({ x: "outcome", y: ["n"] });
    expect(drawnAs("kpi", "raw", columns)).toMatchObject({ field: "n" });
  });

  it("draws no chart of rows with no number", () => {
    expect(drawnAs("bar", "raw", [column("outcome", "string")])).toBeUndefined();
    expect(drawnAs("kpi", "raw", [column("outcome", "string")])).toBeUndefined();
  });
});
