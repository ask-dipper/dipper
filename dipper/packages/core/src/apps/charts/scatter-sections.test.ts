import { describe, expect, it } from "bun:test";
import {
  scatter,
  settledLevels,
  type Column,
  type DatasetResult,
  type ScatterComponent,
} from "@dipper/contracts";
import { overlaySpecOf, scatterOverlays } from "./scatter-overlays.ts";
import { scatterData } from "./scatter.ts";

const number = (name: string): Column => ({ name, title: name, type: "number" });
const at = (age: number, sold: number) => ({ age, sold });

/** Ages 1 to 4, selling 10 to 40: a line at 2 and at 3 has a point on it. */
const result = (truncated = false): DatasetResult => ({
  ...{ comparison: null, note: null, columns: [number("age"), number("sold")] },
  current: { dates: null, truncated, rows: [at(1, 10), at(2, 40), at(3, 20), at(4, 30)] },
});
const plot: ScatterComponent = {
  ...{ id: "ages", type: "scatter", dataset: "products", x: "age", y: "sold" },
};

function sectionsOf(set: Partial<ScatterComponent>, from = result()) {
  const component = { ...plot, ...set };
  const data = scatterData(component, from, {});
  const { axisLines } = settledLevels(component, () => undefined);
  return data === null
    ? undefined
    : scatterOverlays(overlaySpecOf(component, axisLines), data, from.current.truncated).sections;
}
const counts = (...args: Parameters<typeof sectionsOf>) =>
  sectionsOf(...args)?.map(({ label, points }) => [label, points]);

describe("a scatter plot's sections", () => {
  it("count each corner's points, a point on a line past it", () => {
    const sections = [
      { label: "New, slow" },
      { x: 2, label: "Old, slow", color: "warning" as const },
      { y: 2, label: "New, fast" },
      { x: 2, y: 2, label: "Old, fast" },
    ];
    const lines = { x: [{ value: 2 }], y: [{ how: "median" as const }] };
    expect(counts({ reference_lines: lines, sections })).toEqual([
      ["New, slow", 1],
      ["Old, slow", 1],
      ["New, fast", 0],
      ["Old, fast", 2],
    ]);
  });

  it("lie between any number of lines, in the order of their levels", () => {
    const lines = { x: [{ value: 3 }, { value: 2 }] };
    const [middle] = sectionsOf({ reference_lines: lines, sections: [{ x: 2, label: "M" }] }) ?? [];
    expect(middle).toMatchObject({ x: { from: 2, to: 3 }, points: 1 });
    expect(middle?.y).toEqual({ from: undefined, to: undefined });
  });

  it("aren't named beside a line that has no level", () => {
    const sections = [{ label: "Low" }];
    const goal = { value: { dataset: "goals", field: "goal" } };
    expect(counts({ reference_lines: { y: [goal] }, sections })).toEqual([]);
    const median = { y: [{ how: "median" as const }] };
    expect(counts({ reference_lines: median, sections }, result(true))).toEqual([]);
  });

  it("leave out the count when rows are missing", () => {
    const lines = { y: [{ value: 25 }] };
    const sections = [{ label: "Low" }];
    expect(counts({ reference_lines: lines, sections }, result(true))).toEqual([
      ["Low", undefined],
    ]);
  });

  it("are refused with no lines, past the lines, or twice in one place", () => {
    const problems = (set: Partial<ScatterComponent>) =>
      scatter.bind({ ...plot, ...set }).fieldProblems;
    const sections = [{ x: 2, label: "Old" }];
    expect(problems({ sections })).toEqual([
      "ages names sections, which its reference lines make. Set reference_lines too.",
    ]);
    expect(problems({ sections, reference_lines: { y: [{ value: 5 }] } })).toEqual([
      "ages names section Old at x 2, y 1, but its reference lines make 1 across and 2 up.",
    ]);
    const twice = [...sections, { x: 2, y: 1, label: "Older" }];
    expect(problems({ sections: twice, reference_lines: { x: [{ value: 5 }] } })).toEqual([
      "ages names the section at x 2, y 1 more than once.",
    ]);
  });
});
