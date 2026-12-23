// Made-up cubes and rows for the Data page's stories and tests: Acme as Sam, in marketing, sees
// it. Sam doesn't have the pii scope, so customer emails are hidden, and finance sees more.
import type { CubeList, ListedCube, QueryInput, QueryResult } from "@dipper/core/browser";

export const ORDERS: ListedCube = {
  name: "orders",
  title: "Orders",
  description: "One row for each order, on the day it was placed.",
  icon: "shopping-cart",
  date: "orders.ordered_at",
  columns: [
    {
      name: "orders.sales_channel",
      kind: "dimension",
      title: "Sales channel",
      description: "The channel or app that created the order, such as web or pos.",
      type: "string",
    },
    {
      name: "orders.customer_type",
      kind: "dimension",
      title: "Customer type",
      description: "New for a customer's first order, returning for their later ones.",
      type: "string",
    },
    { name: "orders.ordered_at", kind: "dimension", title: "Order date", type: "time" },
    { name: "orders.is_gift", kind: "dimension", title: "Gift", type: "boolean" },
    {
      name: "orders.count",
      kind: "metric",
      title: "Orders",
      description: "Orders placed, less those cancelled since.",
      type: "number",
      calculation: { aggregation: "count", filters: ["NOT {CUBE}.is_cancelled"] },
    },
    {
      name: "orders.order_value",
      kind: "metric",
      title: "Order value",
      description: "Product sales after discounts, plus shipping, before tax.",
      type: "number",
      calculation: { aggregation: "sum", sql: "order_value", rollingWindow: "trailing 7 day" },
    },
  ],
  segments: [
    {
      name: "orders.returning_customers",
      title: "Returning customers",
      description: "Known customers' later orders, after their first one that wasn't cancelled.",
    },
    { name: "orders.big_orders", title: "Big orders" },
  ],
  joins: [{ cube: "visits", relationship: "many_to_one" }],
  restrictedColumns: 3,
};

const VISITS: ListedCube = {
  name: "visits",
  title: "Visits",
  icon: "box",
  columns: [
    { name: "visits.landing_page", kind: "dimension", title: "Landing page", type: "string" },
    { name: "visits.sessions", kind: "metric", title: "Sessions", type: "number" },
  ],
  segments: [],
  joins: [],
  restrictedColumns: 0,
};

export const ACME_CUBES: CubeList = { cubes: [ORDERS, VISITS], restrictedCubes: 1 };

type ResultColumn = QueryResult["columns"][number];
const TYPES: Readonly<Record<string, ResultColumn["type"]>> = {
  time: "time",
  number: "number",
  boolean: "boolean",
};

const column = (cube: ListedCube, name: string): ResultColumn => {
  const found = cube.columns.find((each) => each.name === name);
  const title = found?.title ?? name;
  return {
    name,
    title,
    shortTitle: title,
    type: TYPES[found?.type ?? ""] ?? "string",
    ...(name === "orders.order_value" ? { format: "currency" } : {}),
  };
};

const ORDER_ROWS: QueryResult["rows"] = [
  ["web", "new", "2026-11-18T09:12:40.000", false, 55.55],
  ["web", "returning", "2026-11-18T08:47:02.000", true, 33.45],
  ["pos", "guest", "2026-11-17T17:30:00.000", false, 43.95],
  ["web", null, "2026-11-17T00:00:00.000", false, 120],
].map(([channel, type, at, gift, value]) => ({
  "orders.sales_channel": channel ?? null,
  "orders.customer_type": type ?? null,
  "orders.ordered_at": at ?? null,
  "orders.is_gift": gift ?? null,
  // What each row adds to each metric, as Cube sends an ungrouped row.
  "orders.count": 1,
  "orders.order_value": value ?? null,
}));

/** A query.run that answers the Data page: a cube's rows, each with what it adds to each metric. */
export async function sampleQuery(query: QueryInput): Promise<QueryResult> {
  const members = [...(query.dimensions ?? []), ...(query.measures ?? [])];
  const cube = members[0]?.startsWith("visits.") === true ? VISITS : ORDERS;
  return Promise.resolve({
    columns: members.map((name) => column(cube, name)),
    rows: cube === ORDERS ? ORDER_ROWS : [{ "visits.landing_page": "/", "visits.sessions": 1 }],
    ...(query.total === true ? { total: cube === ORDERS ? 20_163 : 1 } : {}),
    truncated: false,
  });
}
