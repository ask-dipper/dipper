import { expect, it } from "bun:test";
import { queryAnswer } from "./data-reads.ts";

const result = {
  columns: [{ name: "orders.count", title: "Orders", type: "number" }],
  rows: [{ "orders.count": 9 }],
  truncated: false,
};

it("gives a custom app's query the time its data is complete up to, as a dataset's", () => {
  const asOf = "2026-03-02T05:00:00.000Z";
  expect(queryAnswer({ result, asOf })).toEqual<unknown>({ ...result, asOf });
  // Null says the time isn't known, which an app shows differently from current data.
  expect(queryAnswer({ result, asOf: null })).toEqual<unknown>({ ...result, asOf: null });
  expect(queryAnswer({ result })).toEqual<unknown>(result);
});

it("refuses a reply that isn't a query's rows", () => {
  expect(() => queryAnswer({ result: { rows: "none" } })).toThrow();
});
