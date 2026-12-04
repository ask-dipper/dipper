import { Value } from "typebox/value";
import { describe, expect, it } from "vitest";
import { combo } from "./combo.ts";
import { AnswerComponent, boundOf } from "./index.ts";

const chart = {
  id: "rev_rate",
  type: "combo" as const,
  dataset: "weekly",
  bars: ["sales.net_revenue"],
  lines: ["sales.return_rate"],
};

const weekly = {
  grouping: ["sales.week"],
  measures: ["sales.net_revenue", "sales.orders", "sales.return_rate"],
  filtered: [],
};

describe("a combo chart", () => {
  it("needs at least one bar and one line", () => {
    expect(Value.Check(combo.schema, chart)).toBe(true);
    expect(Value.Check(combo.schema, { ...chart, x: "sales.week", events: false })).toBe(true);
    expect(Value.Check(combo.schema, { ...chart, bars: [] })).toBe(false);
    expect(Value.Check(combo.schema, { ...chart, lines: [] })).toBe(false);
    expect(Value.Check(combo.schema, { ...chart, y: ["sales.orders"] })).toBe(false);
  });

  it("reads its x, then its bars, then its lines, and answers with them", () => {
    const bound = boundOf({ ...chart, x: "sales.week", title: "Revenue and returns" });
    expect(bound.fields).toEqual(["sales.week", "sales.net_revenue", "sales.return_rate"]);
    expect(bound.answer).toEqual({
      type: "combo",
      x: "sales.week",
      bars: ["sales.net_revenue"],
      lines: ["sales.return_rate"],
      title: "Revenue and returns",
    });
    expect(Value.Check(AnswerComponent, bound.answer)).toBe(true);
  });

  it("with no x shows its groups before its measures", () => {
    const columns = [
      { name: "sales.channel", title: "Channel", type: "string" as const },
      { name: "sales.net_revenue", title: "Net revenue", type: "number" as const },
      { name: "sales.return_rate", title: "Return rate", type: "number" as const },
    ];
    expect(boundOf(chart).shown(columns)).toEqual([
      "sales.channel",
      "sales.net_revenue",
      "sales.return_rate",
    ]);
  });

  it("takes formats and labels for its bars and its lines, and no other field", () => {
    const set = {
      formats: { "sales.return_rate": { decimals: 1 } },
      labels: { "sales.net_revenue": "Net sales" },
    };
    expect(boundOf({ ...chart, ...set }).fieldProblems).toEqual([]);
    const other = {
      formats: { "sales.orders": { decimals: 0 } },
      labels: { "sales.orders": "Orders" },
    };
    expect(boundOf({ ...chart, ...other }).fieldProblems).toEqual([
      "rev_rate sets a format for sales.orders, which it doesn't show. It shows: sales.net_revenue, sales.return_rate.",
      "rev_rate sets a label for sales.orders, which it doesn't show. It shows: sales.net_revenue, sales.return_rate.",
    ]);
  });

  it("reads a dataset grouped by x alone, with measures as bars and lines", () => {
    expect(boundOf(chart).datasetProblems(weekly)).toEqual([]);
    expect(boundOf({ ...chart, x: "sales.week" }).datasetProblems(weekly)).toEqual([]);
    expect(
      boundOf(chart).datasetProblems({ ...weekly, grouping: ["sales.week", "sales.channel"] }),
    ).toEqual([
      "rev_rate supports one grouping dimension, its x: a combo chart has no series split.",
    ]);
    expect(boundOf({ ...chart, x: "sales.channel" }).datasetProblems(weekly)).toEqual([
      "rev_rate's x must name a grouping dimension in dataset weekly.",
    ]);
    expect(
      boundOf({ ...chart, bars: ["sales.week"], lines: ["sales.aov"] }).datasetProblems(weekly),
    ).toEqual([
      "rev_rate's bars must name measures in dataset weekly: sales.week.",
      "rev_rate's lines must name measures in dataset weekly: sales.aov.",
    ]);
  });

  it("draws a measure as a bar or as a line, not both", () => {
    const twice = {
      ...chart,
      bars: ["sales.net_revenue", "sales.orders"],
      lines: ["sales.orders"],
    };
    expect(boundOf(twice).datasetProblems(weekly)).toEqual([
      "rev_rate draws sales.orders as both a bar and a line. Name it in one of them.",
    ]);
  });
});
