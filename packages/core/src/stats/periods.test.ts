import { expect, it } from "bun:test";
import { contextIn } from "../commands/client-repo.ts";
import type { CubeQuery, QueryResult } from "../cube/schema.ts";
import { checkSpacing, completeRows } from "./periods.ts";

const context = {
  ...contextIn("/nowhere", "sam@acme.com", { apiUrl: "http://127.0.0.1", secret: "test" }),
  now: () => new Date("2026-11-11T17:00:00Z"),
};
function data(column: string, days: string[]): QueryResult {
  return {
    columns: [{ name: column, title: "Period", type: "time" }],
    rows: days.map((day) => ({ [column]: `${day}T00:00:00.000` })),
    truncated: false,
  };
}
it("excludes a Sunday week still in progress even when the client's week starts Monday", () => {
  const query: CubeQuery = {
    timeDimensions: [{ dimension: "orders.ordered_at", granularity: "week_sunday" }],
  };
  const column = "orders.ordered_at.week_sunday";
  expect(
    completeRows(data(column, ["2026-11-01", "2026-11-08"]), query, context, false).rows,
  ).toHaveLength(1);
});
it("leaves out both partially selected edge months, unless explicitly requested", () => {
  const query: CubeQuery = {
    timeDimensions: [
      {
        dimension: "orders.ordered_at",
        granularity: "month",
        dateRange: ["2026-08-15", "2026-10-15"],
      },
    ],
  };
  const column = "orders.ordered_at.month";
  const rows = data(column, ["2026-08-01", "2026-09-01", "2026-10-01"]);
  expect(completeRows(rows, query, context, false).rows).toEqual([
    { [column]: "2026-09-01T00:00:00.000" },
  ]);
  expect(completeRows(rows, query, context, true).rows).toHaveLength(3);
});
it("names repeated periods, and only the first few of many missing ones", () => {
  const query: CubeQuery = {
    timeDimensions: [{ dimension: "orders.ordered_at", granularity: "week" }],
  };
  const column = "orders.ordered_at.week";
  expect(() => {
    checkSpacing(data(column, ["2026-09-07", "2026-09-07"]).rows, query, "The query");
  }).toThrow(
    "The query has more than one row for 1 week period: 2026-09-07. Statistics needs one row per period.",
  );
  expect(() => {
    checkSpacing(data(column, ["2026-08-03", "2026-09-28"]).rows, query, "The query");
  }).toThrow(
    "The query has no row for 7 week periods: 2026-08-10, 2026-08-17, 2026-08-24, 2026-08-31, 2026-09-07, and 2 more.",
  );
  expect(() => {
    checkSpacing(data(column, ["2026-09-07", "2026-09-14"]).rows, query, "The query");
  }).not.toThrow();
});
