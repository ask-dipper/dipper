import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { checkApp } from "./check.ts";

/** Two charts of the same weeks side by side, each with what the test gives its y_axis. */
function app(first: string, second: string, extra = ""): string {
  return `
id: side-by-side
title: Side by side
inputs:
  range:
    type: date_range
    default: { operator: in_last, count: 8, unit: week, completed: true }
datasets:
  weekly:
    measures: [orders.net_revenue, orders.count]
    timeDimension: { dimension: orders.ordered_at, granularity: week, dateRange: $range }
layout:
  - { id: revenue, type: bar, at: { x: 0, y: 0, w: 6, h: 16 }, dataset: weekly, y: [orders.net_revenue]${first} }
  - { id: orders, type: line, at: { x: 6, y: 0, w: 6, h: 16 }, dataset: weekly, y: [orders.count]${second}${extra} }
`;
}

function problems(yaml: string): readonly string[] {
  const checked = checkApp(parse(yaml), "monday");
  return checked.ok ? [] : checked.problems;
}

describe("a chart's y_axis", () => {
  it("takes fixed ends, a shared scale, or both", () => {
    expect(problems(app(", y_axis: { min: 0, max: 100000 }", ""))).toEqual([]);
    expect(problems(app(", y_axis: { scale: sales }", ", y_axis: { scale: sales }"))).toEqual([]);
    expect(
      problems(app(", y_axis: { scale: sales, min: 0 }", ", y_axis: { scale: sales, min: 0 }")),
    ).toEqual([]);
  });

  it("refuses an empty one, and anything else in it", () => {
    expect(problems(app(", y_axis: {}", ""))).not.toEqual([]);
    expect(problems(app(", y_axis: { top: 5 }", ""))).not.toEqual([]);
    expect(problems(app(", y_axis: { scale: Sales! }", ""))).not.toEqual([]);
  });

  it("refuses a min that isn't below its max", () => {
    expect(problems(app(", y_axis: { min: 10, max: 10 }", ""))).toEqual([
      "revenue's y_axis sets min 10, which isn't below its max 10.",
    ]);
  });

  it("refuses a chart with a right axis", () => {
    expect(
      problems(
        app(
          "",
          ", y: [orders.count, orders.net_revenue], right: [orders.net_revenue], y_axis: { max: 5 }",
        ).replace("y: [orders.count], y:", "y:"),
      ),
    ).toEqual(["orders has a right axis, which takes no y_axis yet. Remove right, or its y_axis."]);
  });

  it("refuses charts in one scale that set the same end differently", () => {
    expect(
      problems(app(", y_axis: { scale: sales, max: 10 }", ", y_axis: { scale: sales, max: 20 }")),
    ).toEqual([
      "revenue and orders share the scale sales but set its max differently: 10 and 20. Set it the same on both, or on one only.",
    ]);
  });

  it("lets one chart set an end for the whole scale", () => {
    expect(
      problems(app(", y_axis: { scale: sales, min: 0 }", ", y_axis: { scale: sales }")),
    ).toEqual([]);
  });
});
