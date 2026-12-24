import { expect, it } from "bun:test";
import { contextIn } from "../commands/client-repo.ts";
import type { CubeQuery } from "../cube/schema.ts";
import { axisOf, checkSpacing, finishedRows } from "./periods.ts";

type TimeDimension = NonNullable<CubeQuery["timeDimensions"]>[number];
type Granularity = NonNullable<TimeDimension["granularity"]>;

const context = {
  ...contextIn("/nowhere", "sam@acme.com", { apiUrl: "http://127.0.0.1", secret: "test" }),
  now: () => new Date("2026-11-11T17:00:00Z"),
};
const rowsOf = (column: string, days: string[]) =>
  days.map((day) => ({ [column]: `${day}T00:00:00.000` }));

it("reads the query's one time dimension with a granularity, and none for hours", () => {
  const by = (...granularities: Granularity[]): CubeQuery => ({
    timeDimensions: granularities.map((granularity) => ({
      dimension: "orders.ordered_at",
      granularity,
    })),
  });
  expect(axisOf({})).toBeUndefined();
  expect(axisOf(by("hour"))).toBeUndefined();
  expect(axisOf(by("week_sunday"))).toEqual({
    column: "orders.ordered_at.week_sunday",
    unit: "week",
  });
  expect(() => axisOf(by("day", "month"))).toThrow("Give one time dimension a granularity");
});

it("leaves out a Sunday week still in progress, even when the client's week starts Monday", () => {
  const axis = { column: "orders.ordered_at.week_sunday", unit: "week" } as const;
  const rows = rowsOf(axis.column, ["2026-11-01", "2026-11-08"]);
  expect(finishedRows(rows, { axis, range: undefined, context })).toEqual({
    rows: rows.slice(0, 1),
    warnings: ["Unfinished periods were left out."],
  });
});

it("leaves out both partly selected edge months, and needs explicit dates to tell", () => {
  const axis = { column: "orders.ordered_at.month", unit: "month" } as const;
  const rows = rowsOf(axis.column, ["2026-08-01", "2026-09-01", "2026-10-01"]);
  const kept = finishedRows(rows, { axis, range: ["2026-08-15", "2026-10-15"], context });
  expect(kept.rows).toEqual(rows.slice(1, 2));
  expect(() => finishedRows(rows, { axis, range: "last 90 days", context })).toThrow(
    "Use explicit [from, to] dates",
  );
});

it("names only the first few of many missing periods", () => {
  const axis = { column: "orders.ordered_at.week", unit: "week" } as const;
  expect(() => {
    checkSpacing(rowsOf(axis.column, ["2026-08-03", "2026-09-28"]), axis, "data");
  }).toThrow(
    "data has no row for 7 week periods: 2026-08-10, 2026-08-17, 2026-08-24, 2026-08-31, 2026-09-07, and 2 more.",
  );
  expect(() => {
    checkSpacing(rowsOf(axis.column, ["2026-09-07", "2026-09-14"]), axis, "data");
  }).not.toThrow();
});
