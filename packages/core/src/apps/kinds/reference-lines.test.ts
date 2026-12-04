import { describe, expect, it } from "vitest";
import { Value } from "typebox/value";
import {
  levelOf,
  referenceLineProblems,
  ReferenceLines,
  ScatterReferenceLines,
} from "./reference-lines.ts";

describe("ReferenceLines", () => {
  it("takes a preset value, and an average or a median", () => {
    expect(Value.Check(ReferenceLines, [{ value: 50_000 }])).toBe(true);
    expect(Value.Check(ReferenceLines, [{ value: 0.4, label: "Target", color: "good" }])).toBe(
      true,
    );
    expect(Value.Check(ReferenceLines, [{ how: "median" }])).toBe(true);
    expect(
      Value.Check(ReferenceLines, [{ how: "average", of: "orders.count", label: "Typical" }]),
    ).toBe(true);
  });

  it("refuses a line that is both, neither, or drawn another way", () => {
    expect(Value.Check(ReferenceLines, [{ value: 1, how: "median" }])).toBe(false);
    expect(Value.Check(ReferenceLines, [{ label: "Target" }])).toBe(false);
    expect(Value.Check(ReferenceLines, [{ how: "max" }])).toBe(false);
    expect(Value.Check(ReferenceLines, [{ value: 1, color: "red" }])).toBe(false);
    expect(Value.Check(ReferenceLines, [{ how: "median", color: "good" }])).toBe(false);
  });

  it("takes one to four lines", () => {
    expect(Value.Check(ReferenceLines, [])).toBe(false);
    const lines = [1, 2, 3, 4, 5].map((value) => ({ value }));
    expect(Value.Check(ReferenceLines, lines.slice(0, 4))).toBe(true);
    expect(Value.Check(ReferenceLines, lines)).toBe(false);
  });
});

describe("ScatterReferenceLines", () => {
  it("takes lines for either axis, or both, each set on its own", () => {
    expect(Value.Check(ScatterReferenceLines, { x: [{ how: "median" }] })).toBe(true);
    expect(Value.Check(ScatterReferenceLines, { y: [{ value: 50, label: "Target" }] })).toBe(true);
    expect(
      Value.Check(ScatterReferenceLines, {
        x: [
          { value: 40, color: "accent" },
          { how: "average", label: "Typical day" },
        ],
        y: [{ how: "median" }],
      }),
    ).toBe(true);
  });

  it("refuses a list as a series chart has it, no axis, and an axis with no lines", () => {
    expect(Value.Check(ScatterReferenceLines, [{ value: 50 }])).toBe(false);
    expect(Value.Check(ScatterReferenceLines, {})).toBe(false);
    expect(Value.Check(ScatterReferenceLines, { x: [] })).toBe(false);
    expect(Value.Check(ScatterReferenceLines, { z: [{ value: 1 }] })).toBe(false);
  });

  it("refuses a measure on an average or a median, since an axis draws one field", () => {
    expect(Value.Check(ScatterReferenceLines, { y: [{ how: "median", of: "orders.count" }] })).toBe(
      false,
    );
  });

  it("takes at most four lines on an axis", () => {
    const lines = [1, 2, 3, 4, 5].map((value) => ({ value }));
    expect(Value.Check(ScatterReferenceLines, { x: lines.slice(0, 4), y: lines.slice(0, 4) })).toBe(
      true,
    );
    expect(Value.Check(ScatterReferenceLines, { x: lines })).toBe(false);
  });
});

describe("referenceLineProblems", () => {
  const chart = (y: string[], reference_lines: ReferenceLines) => ({
    id: "trend",
    y,
    reference_lines,
  });

  it("accepts a measure the chart draws, and none when it draws one", () => {
    expect(referenceLineProblems(chart(["orders.count"], [{ how: "median" }]))).toEqual([]);
    expect(
      referenceLineProblems(
        chart(["orders.count", "orders.net_revenue"], [{ how: "average", of: "orders.count" }]),
      ),
    ).toEqual([]);
    expect(referenceLineProblems({ id: "trend", y: ["orders.count"] })).toEqual([]);
  });

  it("refuses a measure the chart doesn't draw", () => {
    expect(
      referenceLineProblems(chart(["orders.count"], [{ how: "median", of: "orders.aov" }])),
    ).toEqual([
      "trend draws a reference line of orders.aov, which it doesn't show. It shows: orders.count.",
    ]);
  });

  it("asks which measure when the chart draws several", () => {
    expect(
      referenceLineProblems(chart(["orders.count", "orders.net_revenue"], [{ how: "average" }])),
    ).toEqual([
      "trend draws several measures, so its average reference line has to name one with of: orders.count, orders.net_revenue.",
    ]);
  });
});

describe("levelOf", () => {
  it("is the mean of the values", () => {
    expect(levelOf("average", [1, 2, 6])).toBe(3);
  });

  it("is the middle value, or the mean of the middle two", () => {
    expect(levelOf("median", [9, 1, 4])).toBe(4);
    expect(levelOf("median", [9, 1, 4, 2])).toBe(3);
    expect(levelOf("median", [5])).toBe(5);
  });

  it("is nothing without values", () => {
    expect(levelOf("average", [])).toBeNull();
    expect(levelOf("median", [])).toBeNull();
  });
});
