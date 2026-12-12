import { expect, it } from "bun:test";
import { queriesOf, quotedAt, says, saysQuoted } from "./numbers.ts";
import type { SavedQuery } from "@dipper/agent/browser";

const REVENUE = "sales.net_revenue";
const CHANNEL = "sales.sales_channel";

const query: SavedQuery = {
  name: "q3f9a1",
  columns: [
    { name: CHANNEL, title: "Sales channel", type: "string" },
    { name: REVENUE, title: "Net revenue", type: "number", aggType: "sum", format: "currency" },
  ],
  rows: [{ [CHANNEL]: "Online store", [REVENUE]: 41_249.6 }],
  asOf: null,
};

it("allows for display rounding, and nothing more", () => {
  expect(says("$41,250", 41_249.6)).toBe(true);
  expect(says("$41.2K", 41_249.6)).toBe(true);
  expect(says("41.2 thousand", 41_249.6)).toBe(true);
  expect(says("$41,200", 41_249.6)).toBe(false);
  expect(says("$41.3K", 41_249.6)).toBe(false);
  expect(says("about a lot", 41_249.6)).toBe(false);
});

it("reads a percent as a fraction or as the number itself, and a minus sign", () => {
  expect(says("12.3%", 0.1234)).toBe(true);
  expect(says("12.3%", 12.34)).toBe(true);
  expect(says("12.3%", 0.2)).toBe(false);
  expect(says("-$300", -300)).toBe(true);
  expect(says("($300)", -300)).toBe(true);
  expect(says("$300", -300)).toBe(false);
});

it("finds the number a tag points at in the conversation's saved results", () => {
  const queries = queriesOf({
    history: [{ type: "tool_result", callId: "c1", ok: true, query }],
    live: [
      {
        kind: "tool",
        callId: "c2",
        tool: "query.run",
        state: "ok",
        query: { ...query, name: "q2" },
      },
    ],
  });
  expect([...queries.keys()]).toEqual(["q3f9a1", "q2"]);
  expect(quotedAt(queries, `q2/0/${REVENUE}`)?.value).toBe(41_249.6);
  // No such result, row, or field, and a cell that isn't a number.
  expect(quotedAt(queries, `q9/0/${REVENUE}`)).toBeUndefined();
  expect(quotedAt(queries, `q2/1/${REVENUE}`)).toBeUndefined();
  expect(quotedAt(queries, "q2/0/sales.orders")).toBeUndefined();
  expect(quotedAt(queries, `q2/0/${CHANNEL}`)).toBeUndefined();
});

it("takes a number without its sign only for a measure stored as a negative amount", () => {
  const column = { name: "sales.discounts", title: "Discounts", type: "number" as const };
  expect(saysQuoted("$4,285.20", { column: { ...column, negative: true }, value: -4285.2 })).toBe(
    true,
  );
  expect(saysQuoted("-$4,285.20", { column: { ...column, negative: true }, value: -4285.2 })).toBe(
    true,
  );
  expect(saysQuoted("$4,285.20", { column, value: -4285.2 })).toBe(false);
  expect(saysQuoted("-$4,285.20", { column, value: -4285.2 })).toBe(true);
});
