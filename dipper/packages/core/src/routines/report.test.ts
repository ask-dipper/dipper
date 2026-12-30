import { expect, it } from "bun:test";
import { reportOf } from "./report.ts";

it("names a query's columns as the app does, not with the cube's name in front", () => {
  const result = {
    columns: [
      { name: "orders.count", title: "Orders Orders", shortTitle: "Orders", type: "number" },
    ],
    rows: [{ "orders.count": 28_428 }],
    truncated: false,
  };
  expect(reportOf({ command: "query.run", input: {} }, result)).toBe("Orders: 28,428");
});

it("gives an app's summary as its own words, and says why it isn't newer", () => {
  const call = { command: "app.summary", input: { app: "sales", component: "brief" } };
  const updatedAt = "2026-11-18T13:00:00.000Z";
  expect(reportOf(call, { text: "Six orders.", updatedAt })).toBe("Six orders.");
  expect(reportOf(call, { text: "Six orders.", updatedAt, problem: "Try again." })).toBe(
    "Six orders.\n\nThis is the last one, from 2026-11-18T13:00:00.000Z. Try again.",
  );
  expect(reportOf(call, { text: null, updatedAt: null, problem: "Try again." })).toBe(
    "The summary has no text yet. Try again.",
  );
});
