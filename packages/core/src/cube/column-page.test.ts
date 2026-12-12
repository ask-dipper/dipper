import { expect, it } from "bun:test";
import { appendTo, columnReader, type ColumnBatch } from "./column-page.ts";
import type { QueryResult } from "./schema.ts";

it("materializes only the retained rows and keeps nulls and unusual member names", () => {
  const fields: ColumnBatch["fields"] = new Map<string, Float64Array | (string | null)[]>([
    ["__proto__", ["first", null, "overflow"]],
    ["constructor", new Float64Array([Number.NaN, -0, 3])],
  ]);
  const columns: QueryResult["columns"] = [
    { name: "__proto__", title: "First", type: "string" },
    { name: "constructor", title: "Second", type: "number" },
  ];
  const rows: QueryResult["rows"] = [];
  appendTo(rows, { columns, rows: { length: 2, fields }, truncated: true });
  expect(rows).toStrictEqual([
    { ["__proto__"]: "first", constructor: null },
    { ["__proto__"]: null, constructor: -0 },
  ]);
});

it("leaves text-heavy data and boolean coercion to the row reader", () => {
  const number = { name: "a", title: "A", type: "number" as const };
  expect(columnReader([number, { name: "b", title: "B", type: "boolean" }])).toBeUndefined();
  const strings: QueryResult["columns"] = ["b", "c", "d"].map((name) => ({
    name,
    type: "string",
    title: name,
  }));
  expect(columnReader([number, ...strings])).toBeUndefined();
});
