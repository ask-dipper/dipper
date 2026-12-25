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
