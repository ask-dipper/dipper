import type { CubeList, ListedCube } from "@dipper/core/browser";
import { expect, test } from "bun:test";
import { ACME_CUBES, ORDERS } from "../../../../stories/sample-data.ts";
import {
  defaultFilters,
  defaultSort,
  filterText,
  isCalculated,
  joinedTo,
  matching,
  rowsLine,
  rowsQuery,
  rulesFor,
  sharedDimensionsOf,
} from "./view.ts";

const { date: _date, ...NO_DATE } = ORDERS;

test("shows the newest rows of a cube with a date, and Cube's own order without one", () => {
  expect(defaultSort(ORDERS)).toEqual({ member: "orders.ordered_at", direction: "desc" });
  expect(defaultSort(NO_DATE)).toBeUndefined();
});

test("opens a cube with a date on its last 30 days, and any other on every row", () => {
  expect(defaultFilters(ORDERS)).toEqual([
    { member: "orders.ordered_at", rule: "in", value: "last 30 days" },
  ]);
  expect(defaultFilters(NO_DATE)).toEqual([]);
});

test("asks for one row per row, with every dimension and what the row adds to each metric", () => {
  expect(rowsQuery(ORDERS, { sort: defaultSort(ORDERS), filters: [] })).toEqual({
    ungrouped: true,
    dimensions: [
      "orders.sales_channel",
      "orders.customer_type",
      "orders.ordered_at",
      "orders.is_gift",
    ],
    measures: ["orders.count", "orders.order_value"],
    order: [["orders.ordered_at", "desc"]],
    limit: 50,
  });
});

test("leaves a metric calculated from other metrics out of the rows, which have no ratio to add", () => {
  const rate = {
    name: "orders.average_order_value",
    kind: "metric",
    title: "Average order value",
    type: "number",
    calculation: { aggregation: "number", sql: "{order_value} / NULLIF({count}, 0)" },
  } as const;
  const cube = { ...ORDERS, columns: [...ORDERS.columns, rate] };
  expect(rowsQuery(cube, { sort: undefined, filters: [] }).measures).toEqual([
    "orders.count",
    "orders.order_value",
  ]);
  expect(isCalculated(rate)).toBe(true);
  expect(ORDERS.columns.some(isCalculated)).toBe(false);
});

test("counts the rows that match only under a date range, so it never counts a whole table", () => {
  const plain = { member: "orders.sales_channel", rule: "is", value: "web" } as const;
  expect(rowsQuery(ORDERS, { sort: undefined, filters: [plain] }).total).toBeUndefined();
  expect(rowsQuery(ORDERS, { sort: undefined, filters: defaultFilters(ORDERS) }).total).toBe(true);
});

test("sends a date range as a time dimension and every other rule as a filter", () => {
  const filters = [
    { member: "orders.sales_channel", rule: "is", value: "web" },
    { member: "orders.ordered_at", rule: "in", value: "last 30 days" },
    { member: "orders.customer_type", rule: "empty", value: "ignored" },
  ] as const;
  const expected = {
    filters: [
      { member: "orders.sales_channel", operator: "equals", values: ["web"] },
      { member: "orders.customer_type", operator: "notSet" },
    ],
    timeDimensions: [{ dimension: "orders.ordered_at", dateRange: "last 30 days" }],
  };
  expect(rowsQuery(ORDERS, { sort: undefined, filters })).toMatchObject(expected);
});

test("sends a segment by its name, and writes it in words", () => {
  const segment = { member: "orders.returning_customers", rule: "segment", value: "" } as const;
  expect(rowsQuery(ORDERS, { sort: undefined, filters: [segment] })).toMatchObject({
    segments: ["orders.returning_customers"],
  });
  expect(rowsQuery(ORDERS, { sort: undefined, filters: [segment] }).filters).toBeUndefined();
  expect(rowsQuery(ORDERS, { sort: undefined, filters: [] }).segments).toBeUndefined();
  expect(filterText(segment, ORDERS)).toBe("In Returning customers");
});

test("offers each type of column its own rules", () => {
  expect(rulesFor("string")).toEqual(["is", "is-not", "contains", "empty", "not-empty"]);
  expect(rulesFor("time")).toEqual(["in", "empty", "not-empty"]);
  expect(rulesFor("number")).toContain("at-least");
});

test("writes a filter in words", () => {
  expect(filterText({ member: "orders.sales_channel", rule: "is", value: "web" }, ORDERS)).toBe(
    "Sales channel is web",
  );
  expect(filterText({ member: "orders.customer_type", rule: "empty", value: "" }, ORDERS)).toBe(
    "Customer type is empty",
  );
});

test.each([
  [defaultSort(ORDERS), 50, 20_163, "Newest 50 of 20,163 rows"],
  [
    { member: "orders.ordered_at", direction: "asc" } as const,
    50,
    20_163,
    "Oldest 50 of 20,163 rows",
  ],
  [
    { member: "orders.sales_channel", direction: "desc" } as const,
    50,
    900,
    "Top 50 of 900 rows by Sales channel",
  ],
  [undefined, 50, 900, "50 of 900 rows"],
  [defaultSort(ORDERS), 50, undefined, "Newest 50 rows"],
  [
    { member: "orders.sales_channel", direction: "asc" } as const,
    50,
    undefined,
    "Bottom 50 rows by Sales channel",
  ],
  [undefined, 50, undefined, "50 rows"],
  [undefined, 12, undefined, "All 12 rows"],
  [defaultSort(ORDERS), 36, 36, "All 36 rows"],
  [defaultSort(ORDERS), 1, 1, "All 1 row"],
  [defaultSort(ORDERS), 0, 0, "No rows"],
])("says which rows it shows", (sort, shown, total, line) => {
  expect(rowsLine(ORDERS, sort, { shown, total })).toBe(line);
});

test("finds cubes by their title or a column's", () => {
  const cubes = [ORDERS, { ...ORDERS, name: "visits", title: "Visits", columns: [] }];
  expect(matching(cubes, "").length).toBe(2);
  expect(matching(cubes, " VISIT").map((cube) => cube.name)).toEqual(["visits"]);
  expect(matching(cubes, "channel").map((cube) => cube.name)).toEqual(["orders"]);
});

const joinsOf = (cube: ListedCube, list: CubeList) =>
  joinedTo(cube, list).map(({ cube: other, relationship, theirs }) => [
    other.name,
    relationship,
    theirs,
  ]);

test("lists the cubes a cube joins, then those that join it, from its own side", () => {
  const visits = ACME_CUBES.cubes.find(({ name }) => name === "visits") ?? ORDERS;
  expect(joinsOf(ORDERS, ACME_CUBES)).toEqual([["visits", "many_to_one", false]]);
  expect(joinsOf(visits, ACME_CUBES)).toEqual([["orders", "one_to_many", true]]);
});

test("names each join once, though both cubes declare it", () => {
  const visits: ListedCube = {
    ...ORDERS,
    name: "visits",
    joins: [{ cube: "orders", relationship: "one_to_many" }],
  };
  const list = { cubes: [ORDERS, visits], restrictedCubes: 0 };
  expect(joinsOf(ORDERS, list)).toEqual([["visits", "many_to_one", false]]);
});

test("excludes one-fact splitsOnly dimensions from sharedDimensionsOf, rowsQuery, and default date", () => {
  const scorecard: ListedCube = {
    name: "scorecard",
    title: "Scorecard",
    icon: "box",
    date: "scorecard.report_date",
    columns: [
      {
        name: "scorecard.platform",
        kind: "dimension",
        title: "Platform",
        type: "string",
        splitsOnly: ["scorecard.total_ad_spend"],
      },
      {
        name: "scorecard.report_date",
        kind: "dimension",
        title: "Report date",
        type: "time",
        splitsOnly: ["scorecard.total_ad_spend"],
      },
      { name: "scorecard.day", kind: "dimension", title: "Date", type: "time" },
      { name: "scorecard.net_revenue", kind: "metric", title: "Net revenue", type: "number" },
      { name: "scorecard.total_ad_spend", kind: "metric", title: "Ad spend", type: "number" },
    ],
    segments: [],
    joins: [],
    restrictedColumns: 0,
  };
  expect(sharedDimensionsOf(scorecard.columns).map((col) => col.name)).toEqual(["scorecard.day"]);
  expect(defaultSort(scorecard)).toBeUndefined();
  expect(defaultFilters(scorecard)).toEqual([]);
  expect(rowsQuery(scorecard, { sort: undefined, filters: [] }).dimensions).toEqual([
    "scorecard.day",
  ]);
});
