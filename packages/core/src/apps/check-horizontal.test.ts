import { describe, expect, it } from "bun:test";
import { parse } from "yaml";
import { checkApp } from "./check.ts";

/** The spec's example app (concept/apps.md), adapted to the fixture's Cube model. */
const WEEKLY_SALES = `
id: weekly-sales
title: Weekly sales
inputs:
  range:
    type: date_range
    default: { operator: in_last, count: 8, unit: week, completed: true, compare: previous_period }
  channel:
    type: select
    options: { dimension: orders.channel }
datasets:
  totals:
    measures: [orders.net_revenue, orders.count]
    timeDimension: { dimension: orders.ordered_at, dateRange: $range }
    filters: [{ member: orders.channel, operator: equals, values: [$channel] }]
    compare: true
  revenue_weekly:
    measures: [orders.net_revenue]
    timeDimension: { dimension: orders.ordered_at, granularity: week, dateRange: $range }
layout:
  - { id: rev, type: kpi, at: { x: 0, y: 0, w: 6, h: 8 }, dataset: totals, field: orders.net_revenue }
  - { id: ord, type: kpi, at: { x: 6, y: 0, w: 6, h: 8 }, dataset: totals, field: orders.count }
  - { id: rev_trend, type: line, at: { x: 0, y: 8, w: 8, h: 22 }, dataset: revenue_weekly, x: orders.ordered_at, y: [orders.net_revenue] }
  - { id: vs_budget, type: kpi, at: { x: 8, y: 8, w: 4, h: 8 }, dataset: totals, field: orders.net_revenue, compare: { field: orders.count, label: orders }, requires: [budget] }
  - { id: notes, type: markdown, at: { x: 8, y: 16, w: 4, h: 14 }, text: Read me. }
`;

function problems(yaml: string, weekStart: "monday" | "sunday" = "monday") {
  const checked = checkApp(parse(yaml), weekStart);
  return checked.ok ? [] : checked.problems;
}

/** The example with one piece of text replaced. */
function variant(from: string, to: string): string {
  if (!WEEKLY_SALES.includes(from)) {
    throw new Error(`The example has no ${from}.`);
  }
  return WEEKLY_SALES.replace(from, to);
}

describe("checkApp, for horizontal bars", () => {
  describe("horizontal bars", () => {
    /** The example with a ranking of channels, drawn by the given component fields. */
    const ranking = (fields: string): string =>
      variant(
        "layout:\n",
        `  by_channel:\n    measures: [orders.net_revenue]\n    dimensions: [orders.channel]\nlayout:\n  - { id: top, at: { x: 0, y: 30, w: 8, h: 16 }, dataset: by_channel, y: [orders.net_revenue], ${fields} }\n`,
      );

    it("accepts horizontal on a stacked bar chart of categories", () => {
      const type = "stacked_bar";
      expect(problems(ranking(`type: ${type}, x: orders.channel, horizontal: true`))).toEqual([]);
      expect(problems(ranking(`type: ${type}, horizontal: true`))).toEqual([]);
      expect(problems(ranking(`type: ${type}, horizontal: false`))).toEqual([]);
    });

    it("refuses reference lines on horizontal bars, which draw none yet", () => {
      expect(
        problems(
          ranking(
            "type: bar, x: orders.channel, horizontal: true, reference_lines: [{ value: 1 }]",
          ),
        ),
      ).toEqual([
        "top is horizontal, which draws no reference lines yet. Remove horizontal, or its reference_lines.",
      ]);
    });

    it("refuses horizontal on a line chart", () => {
      expect(problems(ranking("type: line, x: orders.channel, horizontal: true"))).toEqual([
        "top is a line chart, which can't be horizontal. Make it a bar chart, or remove horizontal.",
      ]);
    });

    it("refuses horizontal bars over time, named by x or picked without one", () => {
      const problem =
        "rev_trend's x is time, which reads left to right, so it can't be horizontal. Remove horizontal, or set x to a dimension that isn't time.";
      const bars = WEEKLY_SALES.replace("type: line", "type: bar, horizontal: true");
      expect(problems(bars)).toEqual([problem]);
      expect(problems(bars.replace("x: orders.ordered_at, ", ""))).toEqual([problem]);
    });

    it("accepts time as the split of horizontal bars by category", () => {
      const app = variant(
        "  revenue_weekly:\n",
        "  revenue_weekly:\n    dimensions: [orders.channel]\n",
      ).replace("type: line", "type: bar, horizontal: true");
      expect(problems(app.replace("x: orders.ordered_at", "x: orders.channel"))).toEqual([]);
    });

    it("accepts horizontal bars over a derived dataset, whose columns aren't known yet", () => {
      const app = `${variant("layout:\n", "  share:\n    source: derived\n    sql: SELECT 1 AS part FROM totals\nlayout:\n")}  - { id: shares, type: bar, at: { x: 0, y: 30, w: 8, h: 16 }, dataset: share, y: [part], horizontal: true }\n`;
      expect(problems(app)).toEqual([]);
      expect(
        problems(app.replace("type: bar, at: { x: 0, y: 30", "type: line, at: { x: 0, y: 30")),
      ).toEqual([
        "shares is a line chart, which can't be horizontal. Make it a bar chart, or remove horizontal.",
      ]);
    });
  });
});
