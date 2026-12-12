import { describe, expect, it } from "bun:test";
import { Value } from "typebox/value";
import { sankey, prepareSankey, type SankeyComponent } from "./sankey.ts";
import type { DatasetResult } from "../result.ts";

const chart: SankeyComponent = {
  id: "flow",
  type: "sankey",
  dataset: "edges",
  stages: ["First", "Second", "Third"],
  source_stage: "a",
  source: "b",
  target_stage: "c",
  target: "d",
  value: "n",
  unit: "color pairs",
};
const edge = { a: "First", b: "Blue", c: "Second", d: "Rust", n: 1 };
function result(rows: DatasetResult["current"]["rows"], truncated = false): DatasetResult {
  return {
    columns: ["a", "b", "c", "d", "n"].map((name) => ({
      name,
      title: name,
      type: name === "n" ? "number" : "string",
    })),
    current: { rows, dates: null, truncated },
    comparison: null,
    note: null,
  };
}
describe("basket transitions", () => {
  it.each([["First"], ["First", "First"], ["First", " "], ["A", "B", "C", "D", "E", "F", "G"]])(
    "refuses unusable stage lists (%s)",
    (...stages) => {
      expect(Value.Check(sankey.schema, { ...chart, stages })).toBe(false);
    },
  );
  it("requires ordered distinct stage names and a counting unit in chat too", () => {
    const answer = {
      type: "sankey",
      stages: ["First", "Second"],
      source_stage: "pairs.a",
      source: "pairs.b",
      target_stage: "pairs.c",
      target: "pairs.d",
      value: "pairs.n",
      unit: "pairs",
    };
    expect(Value.Check(sankey.answer, answer)).toBe(true);
    for (const invalid of [
      { stages: ["First", "First"] },
      { stages: ["First"] },
      { unit: " " },
      { source: "bare_field" },
    ]) {
      expect(Value.Check(sankey.answer, { ...answer, ...invalid })).toBe(false);
    }
  });
  it("aggregates duplicate edges without joining journeys through Rust", () => {
    const r = prepareSankey(
      chart,
      result([
        edge,
        edge,
        { ...edge, b: "Cream" },
        { a: "Second", b: "Rust", c: "Third", d: "Green", n: 1 },
        { a: "Second", b: "Rust", c: "Third", d: "Gold", n: 1 },
      ]),
    );
    expect(r).toEqual({
      links: [
        { stage: 0, source: "Blue", target: "Rust", value: 2 },
        { stage: 0, source: "Cream", target: "Rust", value: 1 },
        { stage: 1, source: "Rust", target: "Gold", value: 1 },
        { stage: 1, source: "Rust", target: "Green", value: 1 },
      ],
    });
  });
  it.each([
    { d: null },
    { d: " " },
    { c: "Third" },
    { a: "Other" },
    { a: "Second", c: "First" },
    { n: -1 },
    { n: Infinity },
    { n: "2" },
  ])("rejects malformed rows %o", (change) => {
    expect(prepareSankey(chart, result([edge, { ...edge, ...change }]))).toHaveProperty(
      "problem",
      expect.stringContaining("Row 2"),
    );
  });
  it("requires text endpoints and numeric counts even for an empty result", () => {
    const r = result([]);
    r.columns[0] = { name: "a", title: "A", type: "number" };
    expect(prepareSankey(chart, r)).toHaveProperty("problem", expect.stringContaining("Cast"));
  });
  it("distinguishes empty from partial", () => {
    expect(prepareSankey(chart, result([{ ...edge, n: 0 }]))).toEqual({ links: [] });
    expect(prepareSankey(chart, result([edge], true))).toHaveProperty("problem");
  });
});
