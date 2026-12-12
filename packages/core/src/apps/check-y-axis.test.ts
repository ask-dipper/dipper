import { YAxis } from "@dipper/contracts";
import { describe, expect, it } from "bun:test";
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

  it("accepts y_axis and right_axis min/max on a line chart with a right axis", () => {
    expect(
      problems(
        app(
          "",
          ", y: [orders.count, orders.net_revenue], right: [orders.net_revenue], y_axis: { min: 0, max: 500 }, right_axis: { min: 0, max: 100000 }",
        ).replace("y: [orders.count], y:", "y:"),
      ),
    ).toEqual([]);
  });

  it("refuses y_axis.scale on a line chart with a right axis", () => {
    expect(
      problems(
        app(
          "",
          ", y: [orders.count, orders.net_revenue], right: [orders.net_revenue], y_axis: { scale: sales }",
        ).replace("y: [orders.count], y:", "y:"),
      ),
    ).toEqual([
      "orders has a right axis, so its y_axis takes min and max only, not a shared scale. Remove right, or y_axis.scale.",
    ]);
  });

  it("refuses right_axis when right is unset", () => {
    expect(problems(app("", ", right_axis: { min: 0, max: 1 }"))).toEqual([
      "orders has no right axis, so it takes no right_axis. Add right, or remove right_axis.",
    ]);
  });

  it("refuses right_axis when min is not below max", () => {
    expect(
      problems(
        app(
          "",
          ", y: [orders.count, orders.net_revenue], right: [orders.net_revenue], right_axis: { min: 1, max: 0.5 }",
        ).replace("y: [orders.count], y:", "y:"),
      ),
    ).toEqual(["orders's right_axis sets min 1, which isn't below its max 0.5."]);
  });

  it("accepts y_axis and right_axis on a combo chart, and refuses invalid ends or scale", () => {
    const combo = (extra: string): string => `
id: combo-axes
title: Combo axes
datasets:
  weekly:
    measures: [orders.net_revenue, orders.count]
    dimensions: [orders.channel]
layout:
  - { id: mix, type: combo, at: { x: 0, y: 0, w: 12, h: 16 }, dataset: weekly, x: orders.channel, bars: [orders.net_revenue], lines: [orders.count]${extra} }
`;
    expect(
      problems(combo(", y_axis: { min: 0, max: 50000 }, right_axis: { min: 0, max: 1 }")),
    ).toEqual([]);
    expect(problems(combo(", y_axis: { min: 100, max: 100 }"))).toEqual([
      "mix's y_axis sets min 100, which isn't below its max 100.",
    ]);
    expect(problems(combo(", right_axis: { min: 2, max: 1 }"))).toEqual([
      "mix's right_axis sets min 2, which isn't below its max 1.",
    ]);
    expect(problems(combo(", y_axis: { scale: sales }"))).not.toEqual([]);
  });

  it("documents dual-axis y_axis support in YAxis.description", () => {
    expect(JSON.stringify(YAxis)).not.toContain("Not on a chart with right");
    expect(JSON.stringify(YAxis)).toContain("left axis");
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

  it("refuses a shared scale whose min from one chart isn't below max from another", () => {
    expect(
      problems(app(", y_axis: { scale: sales, max: 100 }", ", y_axis: { scale: sales, min: 150 }")),
    ).toEqual(["Scale sales sets min 150, which isn't below its max 100."]);
  });
});
