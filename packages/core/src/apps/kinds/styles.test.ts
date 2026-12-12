// Series styles (concept/apps.md#series-styles): the colors and strokes a chart sets by hand.
import { Value } from "typebox/value";
import { describe, expect, it } from "bun:test";
import { boundOf, Component } from "@dipper/contracts";

const line = {
  id: "c",
  type: "line" as const,
  dataset: "d",
  y: ["sales.net_revenue", "sales.forecast"],
};
const weekly = {
  grouping: ["sales.week"],
  measures: ["sales.net_revenue", "sales.forecast"],
  filtered: [],
};
const byChannel = { ...weekly, grouping: ["sales.week", "sales.channel"] };

describe("a chart's series colors", () => {
  it("are palette slots from 1 to 8, never color values", () => {
    expect(Value.Check(Component, { ...line, colors: { "sales.forecast": 8 } })).toBe(true);
    expect(Value.Check(Component, { ...line, colors: { "sales.forecast": 9 } })).toBe(false);
    expect(Value.Check(Component, { ...line, colors: { "sales.forecast": 0 } })).toBe(false);
    expect(Value.Check(Component, { ...line, colors: { "sales.forecast": "#f00" } })).toBe(false);
  });

  it("name a measure of a chart no dimension splits", () => {
    const bound = boundOf({ ...line, colors: { "sales.forecast": 3, "sales.orders": 2 } });
    expect(bound.fieldProblems).toEqual([]);
    expect(bound.datasetProblems(weekly)).toEqual([
      "c sets a color for sales.orders, which it doesn't show. It shows: sales.net_revenue, sales.forecast.",
    ]);
  });

  it("name any value of the dimension that splits a chart, since values come and go", () => {
    const bound = boundOf({ ...line, y: ["sales.net_revenue"], colors: { "Paid social": 3 } });
    expect(bound.datasetProblems(byChannel)).toEqual([]);
  });

  it("stay out of an answer", () => {
    const bound = boundOf({ ...line, colors: { "sales.forecast": 3 } });
    expect(bound.answer).toEqual({ type: "line", y: line.y });
  });

  it("name a combo chart's bars and lines", () => {
    const combo = {
      id: "c",
      type: "combo" as const,
      dataset: "d",
      bars: ["sales.net_revenue"],
      lines: ["sales.forecast"],
    };
    expect(boundOf({ ...combo, colors: { "sales.forecast": 2 } }).fieldProblems).toEqual([]);
    expect(boundOf({ ...combo, colors: { "sales.orders": 2 } }).fieldProblems).toEqual([
      "c sets a color for sales.orders, which it doesn't show. It shows: sales.net_revenue, sales.forecast.",
    ]);
  });

  it("name a scatter plot's y when it has no group, and any value when it has one", () => {
    const scatter = {
      id: "s",
      type: "scatter" as const,
      dataset: "d",
      x: "sales.orders",
      y: "sales.net_revenue",
    };
    expect(Value.Check(Component, { ...scatter, colors: { "sales.net_revenue": 4 } })).toBe(true);
    expect(boundOf({ ...scatter, colors: { "sales.net_revenue": 4 } }).fieldProblems).toEqual([]);
    expect(boundOf({ ...scatter, colors: { Email: 4 } }).fieldProblems).toEqual([
      "s sets a color for Email, which it doesn't show. It shows: sales.net_revenue.",
    ]);
    expect(
      boundOf({ ...scatter, group: "sales.channel", colors: { Email: 4 } }).fieldProblems,
    ).toEqual([]);
  });
});

describe("a chart's dashed and dotted lines", () => {
  it("are dashed or dotted, and solid when left out", () => {
    expect(Value.Check(Component, { ...line, strokes: { "sales.forecast": "dashed" } })).toBe(true);
    expect(Value.Check(Component, { ...line, strokes: { "sales.forecast": "dotted" } })).toBe(true);
    expect(Value.Check(Component, { ...line, strokes: { "sales.forecast": "solid" } })).toBe(false);
  });

  it("are for a line or an area chart, whose series are lines", () => {
    const strokes = { "sales.forecast": "dashed" as const };
    expect(boundOf({ ...line, strokes }).fieldProblems).toEqual([]);
    expect(boundOf({ ...line, type: "area", strokes }).fieldProblems).toEqual([]);
    expect(boundOf({ ...line, type: "bar", strokes }).fieldProblems).toEqual([
      "c is a bar chart, which draws no lines to dash. Make it a line or an area chart, or remove strokes.",
    ]);
  });

  it("name a measure of a chart no dimension splits", () => {
    const bound = boundOf({ ...line, strokes: { "sales.orders": "dotted" } });
    expect(bound.datasetProblems(weekly)).toEqual([
      "c sets a stroke for sales.orders, which it doesn't show. It shows: sales.net_revenue, sales.forecast.",
    ]);
    expect(bound.datasetProblems(byChannel)).toEqual([]);
  });

  it("name a combo chart's lines, not its bars", () => {
    const combo = {
      id: "c",
      type: "combo" as const,
      dataset: "d",
      bars: ["sales.net_revenue"],
      lines: ["sales.forecast"],
    };
    expect(boundOf({ ...combo, strokes: { "sales.forecast": "dashed" } }).fieldProblems).toEqual(
      [],
    );
    expect(boundOf({ ...combo, strokes: { "sales.net_revenue": "dashed" } }).fieldProblems).toEqual(
      ["c sets a stroke for sales.net_revenue, which isn't one of its lines: sales.forecast."],
    );
  });
});
