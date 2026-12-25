import { expect, it } from "bun:test";
import type { HistoryItem, SavedQuery } from "./conversation-schema.ts";
import { withQuotedRows } from "./quoted-rows.ts";

const query = (name: string): SavedQuery => ({
  name,
  columns: [{ name: "orders.count", title: "Orders", type: "number" }],
  rows: [1, 2, 3, 4].map((count) => ({ "orders.count": count })),
  asOf: null,
});
const ran = (name: string): HistoryItem => ({
  type: "tool_result",
  callId: name,
  ok: true,
  query: query(name),
});
const asked: HistoryItem = { type: "person", text: "Orders?" };
const says = (text: string): HistoryItem => ({ type: "agent", text });

const rowsOf = (history: readonly HistoryItem[]) =>
  history.flatMap((item) => (item.type === "tool_result" ? [item.query?.rows] : []));

it("keeps the rows answers quote at their own places, and every row of the last reply", () => {
  const history = [
    asked,
    ran("q1"),
    ran("q2"),
    says("There were [3](value:q1/2/orders.count) orders."),
    asked,
    ran("q3"),
    // A later reply may quote an earlier one's rows.
    says("Up from [1](value:q1/0/orders.count)."),
  ];
  expect(rowsOf(withQuotedRows(history))).toEqual([
    [{ "orders.count": 1 }, {}, { "orders.count": 3 }],
    [],
    query("q3").rows,
  ]);
});

it("trims the queries a script showed, and a routine's earlier runs, which no message begins", () => {
  const script: HistoryItem = {
    type: "tool_result",
    callId: "c",
    ok: true,
    shown: [query("q4-1"), query("q4-2")],
  };
  const run: HistoryItem = { type: "dipper", text: "Daily check", at: "2026-11-18T14:00:00.000Z" };
  const [, first, , , second] = withQuotedRows([
    run,
    script,
    says("[2](value:q4-2/1/orders.count) today."),
    run,
    script,
  ]);
  expect(first).toMatchObject({ shown: [{ rows: [] }, { rows: [{}, { "orders.count": 2 }] }] });
  expect(second).toEqual(script);
});
