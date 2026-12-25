// A chart's or a table's numbers read from data (concept/apps.md#numbers-from-data): what each is
// drawn with, and what a card says when there is no number.
import { describe, expect, it } from "bun:test";
import type { Component } from "./kinds/index.ts";
import { levelCells, renameLevels, settledLevels, type LevelRows } from "./levels.ts";

const GOAL = { dataset: "goals", field: "goal" };

const line: Component = {
  id: "trend",
  type: "line",
  dataset: "weekly",
  y: ["revenue"],
  reference_lines: [
    { value: GOAL, label: "Target", color: "good" },
    { value: { field: "floor", row: 2 } },
    { value: 5 },
    { how: "median" },
  ],
  y_axis: { min: 0, max: { ...GOAL, field: "ceiling" } },
};
const table: Component = {
  id: "stock",
  type: "table",
  dataset: "stock",
  cells: { units: { heat: "sequential", max: GOAL, width: 90 } },
  highlight: [
    { when: { field: "units", op: "lt", value: GOAL }, color: "bad" },
    { when: { field: "new", op: "equals", value: true }, color: "accent" },
  ],
};
const scatter: Component = {
  ...{ id: "dots", type: "scatter", dataset: "days", x: "orders", y: "revenue" },
  reference_lines: { x: [{ how: "median" }], y: [{ value: GOAL }] },
};

const ROWS: Readonly<Record<string, LevelRows>> = {
  goals: { rows: [{ goal: 40, ceiling: 90 }] },
  weekly: { rows: [{ floor: 1 }, { floor: 2 }] },
};
const rowsOf = (name: string): LevelRows => ROWS[name];

describe("a number read from data", () => {
  it("takes the place of the cell that holds it", () => {
    expect(settledLevels(line, rowsOf)).toMatchObject({
      reference_lines: [
        { value: 40, label: "Target", color: "good" },
        { value: 2 },
        { value: 5 },
        { how: "median" },
      ],
      y_axis: { min: 0, max: 90 },
      gaps: [],
      waiting: false,
    });
    expect(settledLevels(table, rowsOf)).toMatchObject({
      cells: { units: { heat: "sequential", max: 40, width: 90 } },
      highlight: [{ when: { value: 40 } }, { when: { value: true } }],
    });
    expect(settledLevels(scatter, rowsOf).axisLines).toEqual({
      x: [{ how: "median" }],
      y: [{ value: 40 }],
    });
  });

  it("leaves out what has none, and says which and why", () => {
    const empty = settledLevels(line, () => ({ rows: [{ goal: null }] }));
    expect(empty.reference_lines).toEqual([{ value: 5 }, { how: "median" }]);
    expect(empty.y_axis).toEqual({ min: 0 });
    expect(empty.gaps).toEqual([
      "The value axis' max has no value: dataset goals has no number for ceiling.",
      "The line Target has no value: dataset goals has no number for goal.",
      "A reference line has no value: dataset weekly has no number for floor in row 2.",
    ]);
    const failed = settledLevels(table, () => ({ problem: "You can't see goals." }));
    expect(failed.highlight).toHaveLength(1);
    expect(failed.gaps).toContain("The highlight on units has no value: You can't see goals.");
  });

  it("waits for its dataset without a word", () => {
    expect(settledLevels(line, () => undefined)).toMatchObject({ gaps: [], waiting: true });
  });

  it("is found where the file names it, and renamed there", () => {
    expect(levelCells(line).map(({ dataset, path }) => [dataset, path])).toEqual([
      ["goals", ["y_axis", "max", "dataset"]],
      ["goals", ["reference_lines", 0, "value", "dataset"]],
      ["weekly", undefined],
    ]);
    const to = (name: string): string => `${name}_2`;
    for (const component of [line, table, scatter]) {
      const before = levelCells(component).filter(({ path }) => path !== undefined);
      const after = levelCells(renameLevels(component, to)).filter(({ path }) => path);
      expect(before.length).toBeGreaterThan(0);
      expect(after.map(({ dataset }) => dataset)).toEqual(before.map(() => "goals_2"));
    }
  });
});
