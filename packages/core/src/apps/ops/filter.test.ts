import { expect, it } from "bun:test";
import { readFile } from "node:fs/promises";
import { sourceNames } from "../filter-sources.ts";
import { placedComponents } from "../tree.ts";
import { parseDocument } from "yaml";
import { inputsRead, upstreamsOf, type AppOp, type App } from "@dipper/contracts";
import { checkApp } from "../check.ts";
import { applyOp } from "./apply.ts";
import { inputValues } from "../inputs.ts";
import { cubeQuery } from "../query.ts";
import { bindingProblems } from "../bindings.ts";
import { inputsFromSearch, inputsToSearch } from "../url.ts";

const app: App = {
  id: "sales",
  title: "Sales",
  inputs: { country: { type: "select", options: ["US", "CA"] } },
  datasets: {
    orders: {
      measures: ["orders.count"],
      filters: [
        { member: "orders.country", operator: "equals", values: ["$country"] },
        { member: "orders.fixed", operator: "set" },
      ],
    },
    part: { source: "derived", sql: "select * from orders" },
    result: { source: "derived", sql: "select * from part" },
  },
  layout: ["first", "second"].map((id, i) => ({
    id,
    type: "table",
    dataset: "result",
    at: { x: i * 6, y: 0, w: 6, h: 8 },
  })),
};
const op: AppOp = {
  op: "input.configure",
  name: "country",
  set: { label: "Market" },
  connections: [{ card: "first", source: "orders", field: null }],
};
it.each([false, true])(
  "does not borrow a dataset about to change in the same Apply (reverse=%s)",
  (reverse) => {
    const connections = [
      { card: "a", source: "a", field: null },
      { card: "b", source: "b", field: "orders.region" },
    ];
    const page: App = {
      ...app,
      datasets: {
        a: {
          measures: ["orders.count"],
          filters: [{ member: "orders.country", operator: "equals", values: ["$country"] }],
        },
        b: { measures: ["orders.count"] },
      },
      layout: ["a", "b"].map((id, i) => ({
        type: "table",
        id,
        dataset: id,
        at: { x: i * 6, y: 0, w: 6, h: 8 },
      })),
    };
    const doc = applyOp(
      parseDocument(JSON.stringify(page)),
      { ...op, connections: reverse ? connections.toReversed() : connections },
      "monday",
    );
    const checked = checkApp(doc.toJS(), "monday");
    if (!checked.ok) {
      throw new Error(checked.problems.join(" "));
    }
    const saved = checked.app;
    const predicates = placedComponents(saved).map(({ component }) => {
      const source = sourceNames(saved, component)[0];
      const dataset = source === undefined ? undefined : saved.datasets?.[source];
      if (!dataset || "sql" in dataset) {
        throw new Error("Missing Cube source");
      }
      return cubeQuery(dataset, { country: "US" }, "monday").filters ?? [];
    });
    expect(predicates).toEqual([
      [],
      [{ member: "orders.region", operator: "equals", values: ["US"] }],
    ]);
  },
);
it("drops a previously valid operator link when a binding becomes protected without accepting it in commands", () => {
  const simple: App = {
    ...app,
    inputs: { n: { type: "number", default: 5 } },
    datasets: {
      result: {
        measures: ["orders.count"],
        filters: [{ member: "orders.size", operator: "equals", values: ["$n"] }],
      },
    },
  };
  const override = { n: { op: "gt", args: [3] } };
  const url = inputsToSearch(simple, override);
  expect(inputsFromSearch(simple, url)).toEqual(override);
  const grouped: App = {
    ...simple,
    datasets: {
      result: {
        measures: ["orders.count"],
        filters: [
          {
            or: [
              { member: "orders.size", operator: "equals", values: ["$n"] },
              { member: "orders.fixed", operator: "set" },
            ],
          },
        ],
      },
    },
  };
  const sql: App = {
    ...simple,
    datasets: {
      ...simple.datasets,
      comparison: { source: "derived", sql: "select $n from result" },
    },
  };
  for (const next of [grouped, sql]) {
    const read = inputsFromSearch(next, url);
    expect(read).toEqual({});
    expect(inputValues(next, read, "monday")).toEqual({ n: 5 });
    expect(() => inputValues(next, override, "monday")).toThrow("SQL or a complex filter");
  }
});
it("disconnects Orders alone in a synthetic copy of Weekly sales", async () => {
  const text = await readFile(
    new URL("../../../../../fixtures/client/apps/weekly-sales/app.yaml", import.meta.url),
    "utf8",
  );
  const doc = parseDocument(text);
  function coverage(value: unknown, name: string) {
    const checked = checkApp(value, "monday");
    if (!checked.ok) {
      throw new Error(checked.problems.join(" "));
    }
    const { app: page } = checked;
    return placedComponents(page).flatMap(({ component }) =>
      sourceNames(page, component).some((source) =>
        inputsRead(page.datasets ?? {}, source).includes(name),
      )
        ? [component.id]
        : [],
    );
  }
  expect(coverage(doc.toJS(), "range")).toEqual([
    "rev",
    "ord",
    "aov",
    "rev_trend",
    "channels",
    "order_size",
  ]);
  expect(coverage(doc.toJS(), "channel")).toEqual(["rev", "ord", "aov", "rev_trend", "order_size"]);
  const edited = applyOp(
    doc,
    {
      op: "input.configure",
      name: "channel",
      connections: [{ card: "ord", source: "orders", field: null }],
    },
    "monday",
  );
  expect(coverage(edited.toJS(), "channel")).toEqual(["rev", "aov", "rev_trend", "order_size"]);
  expect(coverage(edited.toJS(), "range")).toEqual(coverage(doc.toJS(), "range"));
});
it("converts single defaults without losing selections and drops stale optional link overrides", () => {
  const doc = parseDocument(JSON.stringify(app));
  doc.setIn(["inputs", "country", "default"], "US");
  const multiple = applyOp(doc, { ...op, connections: [], set: { multiple: true } }, "monday");
  expect(multiple.getIn(["inputs", "country", "default", 0])).toBe("US");
  const single = applyOp(multiple, { ...op, connections: [], set: { multiple: false } }, "monday");
  expect(single.getIn(["inputs", "country", "default"])).toBe("US");
  multiple.setIn(["inputs", "country", "default"], ["US", "CA"]);
  expect(() =>
    applyOp(multiple, { ...op, connections: [], set: { multiple: false } }, "monday"),
  ).toThrow();
  for (const [many, old] of [
    [true, "CA"],
    [false, '["CA"]'],
    [false, "UK"],
  ] as const) {
    const shape: App = {
      ...app,
      inputs: {
        country: many
          ? { type: "select", multiple: true, options: ["US", "CA"] }
          : { type: "select", options: ["US", "CA"] },
      },
    };
    expect(inputsFromSearch(shape, new URLSearchParams({ country: old }))).toEqual({});
    expect(() => inputValues(shape, { country: old }, "monday")).toThrow();
  }
});
it("counts a driver tree as one card and redirects only its connected node", () => {
  const tree = {
    id: "tree",
    type: "driver_tree",
    title: "Tree",
    at: { x: 0, y: 0, w: 12, h: 24 },
    root: {
      id: "top",
      dataset: "other",
      field: "orders.gross",
      children: [{ id: "child", dataset: "orders", field: "orders.count" }],
    },
  };
  const doc = parseDocument(
    JSON.stringify({
      ...app,
      datasets: { ...app.datasets, other: { measures: ["orders.gross"] } },
      layout: [
        tree,
        {
          id: "total",
          type: "kpi",
          dataset: "orders",
          field: "orders.count",
          at: { x: 0, y: 24, w: 6, h: 8 },
        },
      ],
    }),
  );
  const next = applyOp(
    doc,
    { ...op, connections: [{ card: "tree", source: "orders", field: null }] },
    "monday",
  );
  expect(next.getIn(["layout", 0, "root", "children", 0, "dataset"])).toBe("orders_2");
  expect(next.getIn(["layout", 1, "dataset"])).toBe("orders");
  const checked = checkApp(next.toJS(), "monday");
  if (!checked.ok) {
    throw new Error(checked.problems.join(" "));
  }
  expect(
    placedComponents(checked.app).map(({ component }) => sourceNames(checked.app, component)),
  ).toEqual([["other", "orders_2"], ["orders"]]);
});
it("separates only the changed two-level path and leaves fixed predicates intact", () => {
  const before = parseDocument(JSON.stringify(app));
  const doc = applyOp(before, op, "monday");
  const checked = checkApp(doc.toJS(), "monday");
  if (!checked.ok) {
    throw new Error(checked.problems.join(" "));
  }
  const datasets = checked.app.datasets ?? {};
  expect(doc.getIn(["layout", 1, "dataset"])).toBe("result");
  expect(doc.getIn(["layout", 0, "dataset"])).toBe("result_2");
  expect(upstreamsOf(datasets, "result_2")).toEqual(["part_2"]);
  expect(inputsRead(datasets, "result_2")).toEqual([]);
  expect(inputsRead(datasets, "result")).toEqual(["country"]);
  expect(doc.getIn(["datasets", "orders_2", "filters", 0, "member"])).toBe("orders.fixed");
  expect(applyOp(before, op, "monday").toString()).toBe(doc.toString());
  const again = applyOp(
    doc,
    { ...op, connections: [{ card: "first", source: "orders_2", field: null }] },
    "monday",
  );
  expect(again.toJS()).toEqual(doc.toJS());
  const reconnect = applyOp(
    again,
    { ...op, connections: [{ card: "first", source: "orders_2", field: "orders.country" }] },
    "monday",
  );
  expect(reconnect.getIn(["layout", 0, "dataset"])).toBe("result");
  const split = applyOp(reconnect, op, "monday");
  expect(split.toJS()).toEqual(doc.toJS());
});
it("preserves grouped time buckets and refuses to drop a comparison date or grouped predicate", () => {
  const dated: App = {
    ...app,
    inputs: { dates: { type: "date_range" } },
    datasets: {
      result: {
        measures: ["orders.count"],
        timeDimension: { dimension: "orders.day", granularity: "week", dateRange: "$dates" },
      },
    },
  };
  const disconnect: AppOp = {
    ...op,
    name: "dates",
    connections: [{ card: "first", source: "result", field: null }],
  };
  const checked = applyOp(parseDocument(JSON.stringify(dated)), disconnect, "monday");
  expect(checked.getIn(["datasets", "result_2", "timeDimension", "granularity"])).toBe("week");
  expect(checked.getIn(["datasets", "result_2", "timeDimension", "dateRange"])).toBeUndefined();
  const compare = parseDocument(JSON.stringify(dated));
  compare.setIn(["datasets", "result", "compare"], true);
  expect(() => applyOp(compare, disconnect, "monday")).toThrow("comparison");
  const grouped = parseDocument(JSON.stringify(app));
  grouped.setIn(
    ["datasets", "orders", "filters"],
    [
      {
        or: [
          { member: "orders.country", operator: "equals", values: ["$country"] },
          { member: "orders.fixed", operator: "set" },
        ],
      },
    ],
  );
  expect(() => applyOp(grouped, op, "monday")).toThrow("grouped");
});
it("ignores old invalid overrides when opening protected links", () => {
  const inputs: App["inputs"] = {
    country: { type: "select", options: ["CA"], required: true, default: "CA" },
    number: { type: "number", locked: true, default: 1 },
  };
  expect(inputsFromSearch({ inputs }, new URLSearchParams("country=US&number=10"))).toEqual({});
});
it("applies a tab's app-owned default rule and refuses the same override on a grouped source", () => {
  const rule = { op: "notEquals" as const, args: ["North"] };
  const input = { type: "select" as const, options: ["North", "South"] };
  const leaf = { member: "orders.country", operator: "equals" as const, values: ["$market"] };
  const base = {
    id: "sales",
    inputs: { market: { ...input, rule } },
    datasets: { orders: { measures: ["orders.count"], filters: [leaf] } },
  };
  const { market } = inputValues(base, {}, "monday");
  if (market === null || typeof market !== "object" || !("op" in market)) {
    throw new Error("Expected the saved filter rule");
  }
  expect(cubeQuery(base.datasets.orders, { market }, "monday").filters).toEqual([
    { member: "orders.country", operator: "notEquals", values: ["North"] },
  ]);
  const grouped: App = {
    ...app,
    inputs: { market: input },
    datasets: {
      orders: {
        measures: ["orders.count"],
        filters: [{ or: [leaf, { ...leaf, values: ["South"] }] }],
      },
    },
  };
  expect(() =>
    inputValues(grouped, { market: { op: "equals", args: ["North"] } }, "monday"),
  ).toThrow("complex filter");
  expect(inputValues(grouped, { market: null }, "monday")).toEqual({ market: null });
});
it("keeps empty text as a filter value, not a clear or an empty pattern", () => {
  const shape: App = { ...app, inputs: { country: { type: "select", options: ["", "US"] } } };
  const doc = applyOp(
    parseDocument(JSON.stringify(shape)),
    { ...op, connections: [], set: { default: "" } },
    "monday",
  );
  const checked = checkApp(doc.toJS(), "monday");
  if (!checked.ok) {
    throw new Error(checked.problems.join(" "));
  }
  const saved = checked.app;
  expect(inputValues(saved, {}, "monday")).toEqual({ country: "" });
  const dataset = {
    filters: [{ member: "orders.country", operator: "equals" as const, values: ["$country"] }],
  };
  for (const country of [
    "",
    { op: "equals" as const, args: [""] },
    { op: "notEquals" as const, args: [""] },
  ]) {
    expect(inputValues(saved, { country }, "monday")).toEqual({ country });
    expect(cubeQuery(dataset, { country }, "monday").filters).toEqual([
      {
        member: "orders.country",
        operator: typeof country === "string" ? "equals" : country.op,
        values: [""],
      },
    ]);
  }
  expect(() => inputValues(saved, { country: { op: "contains", args: [""] } }, "monday")).toThrow();
});
it("checks typed operators, empty selections, numeric bounds, required and locked values", () => {
  const inputs: App["inputs"] = {
    n: { type: "number", default: 0, required: true },
    country: { type: "select", multiple: true, options: ["US"], locked: true, default: ["US"] },
  };
  const test = { id: "sales", inputs };
  expect(inputValues(test, {}, "monday")["n"]).toBe(0);
  for (const v of [null, [], { op: "between", args: [4, 1] }]) {
    expect(() => inputValues(test, { n: v }, "monday")).toThrow();
  }
  for (const v of [null, [], ["CA"]]) {
    expect(() => inputValues(test, { country: v }, "monday")).toThrow();
  }
  expect(
    bindingProblems({ ...app, inputs: { n: { type: "number", required: true } } }, "monday").join(
      " ",
    ),
  ).toContain("default");
  const values = { n: { op: "between", args: [0, 4] } };
  expect(inputsFromSearch(test, inputsToSearch(test, values))).toEqual(values);
  const dataset = {
    filters: [{ member: "orders.n", operator: "equals" as const, values: ["$n"] }],
  };
  expect(cubeQuery(dataset, { n: { op: "between", args: [0, 4] } }, "monday").filters).toEqual([
    { member: "orders.n", operator: "gte", values: ["0"] },
    { member: "orders.n", operator: "lte", values: ["4"] },
  ]);
  expect(cubeQuery(dataset, { n: { op: "notSet", args: [] } }, "monday").filters).toEqual([
    { member: "orders.n", operator: "notSet" },
  ]);
});
