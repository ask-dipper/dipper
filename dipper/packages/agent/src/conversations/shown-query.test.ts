import { expect, test } from "bun:test";
import { AI_NOTE, type QueryResult } from "@dipper/core";
import { chartTableOf, shownOf } from "./shown.ts";

const label = '<tool-result source="query.run" name="q7abc">';
const called = { tool: "query.run" };
const columns: QueryResult["columns"] = [
  { name: "amount", title: "Total", type: "number" },
  { name: "product", title: "Product", type: "string" },
];
const asOf = "2026-10-02T15:00:00Z";

function reply(last: unknown) {
  const rows: unknown[] = Array.from({ length: 5000 }, (_, i) => ({
    amount: i / 10,
    product: `Model ${String(i)} – Double-sized, "blue" blanket`,
  }));
  rows.push(last);
  return JSON.stringify({ result: { columns, rows, truncated: false, total: rows.length }, asOf });
}

test("number tags keep 500 rows while a later chart reads the whole query", () => {
  const end = { amount: null, product: "Clearance" };
  const blocks = [label, reply(end), "</tool-result>"];
  const { query } = shownOf(called, blocks);
  expect(query?.name).toBe("q7abc");
  expect(query?.asOf).toBe(asOf);
  expect(query?.columns).toEqual(columns);
  expect(query?.rows).toHaveLength(500);
  expect(query?.rows.at(-1)?.["amount"]).toBe(49.9);
  const chart = chartTableOf("query", blocks);
  expect(chart?.table.rows).toHaveLength(5001);
  expect(chart?.table.rows.at(-1)).toEqual(end);
});

test("a malformed row outside the display cap rejects the block and leaves later results available", () => {
  const broken = reply({ amount: { private: true } });
  expect(shownOf(called, [label, broken])).toEqual({});
  const valid = JSON.stringify({ result: { columns, rows: [], truncated: false } });
  expect(shownOf(called, [label, broken, valid]).query).toEqual({
    name: "q7abc",
    columns,
    rows: [],
    asOf: null,
  });
});

test("a script's shown queries are named after the run, and a chart can draw one", () => {
  const query = (amount: number) => ({
    result: { columns, rows: [{ amount, product: "Quilt" }], truncated: false },
    asOf,
  });
  const result = {
    label: "Custom calculation",
    printed: "",
    shown: [query(1), query(2)],
    calls: [{ command: "query.run", ok: true }],
    ms: 5,
  };
  const blocks = ['<tool-result source="code.run" name="q7abc">', JSON.stringify({ result })];
  const { shown } = shownOf({ tool: "code.run", code: "pass" }, blocks);
  expect(shown?.map(({ name }) => name)).toEqual(["q7abc-1", "q7abc-2"]);
  expect(shown?.[1]).toMatchObject({ rows: [{ amount: 2 }], asOf });
  expect(chartTableOf("code", blocks, 2)).toMatchObject({ table: { rows: [{ amount: 2 }] }, asOf });
  expect(chartTableOf("code", blocks, 3)).toBeUndefined();
  expect(chartTableOf("query", blocks, 1)).toBeUndefined();
});

test("a chart of a script's table says when AI wrote part of it", () => {
  const table = { columns, rows: [{ amount: 1, product: "Quilt" }] };
  const run = { label: "Custom calculation", printed: "", table, calls: [], ms: 5 };
  const noteOf = (result: object) =>
    chartTableOf("code", [label, JSON.stringify({ result })])?.note;
  expect(noteOf({ ...run, ai: true })).toBe(AI_NOTE);
  expect(noteOf(run)).toBeUndefined();
  // Chats saved until 2026-12-25 hold the label's old words.
  expect(noteOf({ ...run, label: "Analysis", ai: true })).toBe(AI_NOTE);
});
