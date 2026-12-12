import type { DatasetResult } from "@dipper/core/browser";
import { describe, expect, it } from "bun:test";
import { columnLabel } from "./format.ts";
import { MAX_GROUPS, MAX_POINTS, scatterData as buildScatterData } from "./scatter.ts";

type Rows = DatasetResult["current"]["rows"];

const orders = { name: "orders.count", title: "Orders Count", type: "number" as const };
const revenue = {
  name: "orders.net_revenue",
  title: "Orders Net Revenue",
  shortTitle: "Net Revenue",
  type: "number" as const,
  format: "currency",
};
const product = { name: "products.name", title: "Products Name", type: "string" as const };
const channel = { name: "orders.channel", title: "Orders Channel", type: "string" as const };

const result = (rows: Rows): DatasetResult => ({
  columns: [product, channel, orders, revenue],
  current: { dates: null, rows, truncated: false },
  comparison: null,
  note: null,
});

const row = (name: string, sold: number | null, earned: number | null, via = "Online") => ({
  [product.name]: name,
  [channel.name]: via,
  [orders.name]: sold,
  [revenue.name]: earned,
});

const spec = { x: orders.name, y: revenue.name };

function scatterData(...args: Parameters<typeof buildScatterData>) {
  const data = buildScatterData(...args);
  if (data === null) {
    throw new Error("Expected a scatter plot within the size limits");
  }
  return data;
}

describe("scatterData", () => {
  it("makes one point per row with both values, in x order, in the first color", () => {
    const rows = [row("Quilt", 30, 900), row("Throw", 10, 200), row("Sham", null, 50)];
    const data = scatterData(spec, result(rows), {});
    expect(data.groups).toEqual([{ key: "g0", label: "Net Revenue", color: "var(--chart-1)" }]);
    expect(data.rows.map((point) => [point["label"], point["x"], point["g0"]])).toEqual([
      ["Throw · Online", 10, 200],
      ["Quilt · Online", 30, 900],
    ]);
    expect(data.x.column).toBe(orders);
    expect(data.y.column).toBe(revenue);
  });

  it("spaces x by powers of ten when the plot asks, and every x is above zero", () => {
    const rows = [row("Throw", 12, 200), row("Quilt", 48_000, 900)];
    expect(scatterData(spec, result(rows), {}).logX).toBeUndefined();
    const data = scatterData({ ...spec, x_scale: "log" }, result(rows), {});
    expect(data.logX).toBe(true);
    expect(data.note).toBeUndefined();
    // The points keep their actual values, which the tooltip writes.
    expect(data.rows.map((point) => point["x"])).toEqual([12, 48_000]);
  });

  it("stays linear and says why when a point's x is zero or less", () => {
    const rows = [row("Throw", 0, 200), row("Quilt", 48_000, 900)];
    const data = scatterData({ ...spec, x_scale: "log" }, result(rows), {});
    expect(data.logX).toBeUndefined();
    expect(data.note).toBe(
      "The x axis isn't logarithmic: Orders Count has a value at or below zero.",
    );
    expect(data.rows).toHaveLength(2);
  });

  it("spaces y the same way, each axis on its own", () => {
    const rows = [row("Throw", 12, -200), row("Quilt", 48_000, 900)];
    const both = { ...spec, x_scale: "log" as const, y_scale: "log" as const };
    const data = scatterData(both, result(rows), {});
    expect(data.logX).toBe(true);
    expect(data.logY).toBeUndefined();
    expect(data.note).toBe(
      "The y axis isn't logarithmic: Net Revenue has a value at or below zero.",
    );
    const above = scatterData(both, result([row("Throw", 12, 200), row("Quilt", 48, 900)]), {});
    expect([above.logX, above.logY, above.note]).toEqual([true, true, undefined]);
  });

  it("keeps each point's x exactly, however small or close", () => {
    const rows = [
      row("A", 0.012, 1),
      row("B", 0.0125, 2),
      row("C", 1_000_000.01, 3),
      row("D", 1_000_000.02, 4),
    ];
    const data = scatterData(spec, result(rows), {});
    expect(data.rows.map((point) => point["x"])).toEqual([
      0.012, 0.0125, 1_000_000.01, 1_000_000.02,
    ]);
  });

  it("colors points by the group dimension, in the dataset's order, with its slot map", () => {
    const rows = [row("Quilt", 30, 900, "Online"), row("Throw", 10, 200, "Wholesale")];
    const data = scatterData({ ...spec, group: channel.name }, result(rows), {
      [channel.name]: { Wholesale: 3 },
    });
    expect(data.groups).toEqual([
      { key: "g0", label: "Online", color: "var(--chart-1)" },
      { key: "g1", label: "Wholesale", color: "var(--chart-3)" },
    ]);
    expect(data.rows.map((point) => [point["g0"], point["g1"]])).toEqual([
      [undefined, 200],
      [900, undefined],
    ]);
  });

  it("names each axis, and with no group its points, by the label the plot sets", () => {
    const labels = { [orders.name]: "Units", [revenue.name]: "Sales" };
    const data = scatterData({ ...spec, labels }, result([row("Quilt", 30, 900)]), {});
    expect(columnLabel(data.x.column)).toBe("Units");
    expect(columnLabel(data.y.column)).toBe("Sales");
    expect(data.groups.map((g) => g.label)).toEqual(["Sales"]);
  });

  it("with no group names its points by the series label, leaving the y axis its own", () => {
    const labels = { [revenue.name]: "Sales" };
    const data = scatterData(
      { ...spec, labels, series_label: "Products", colors: { [revenue.name]: 4 } },
      result([row("Quilt", 30, 900)]),
      {},
    );
    expect(columnLabel(data.y.column)).toBe("Sales");
    expect(data.groups).toEqual([{ key: "g0", label: "Products", color: "var(--chart-4)" }]);
  });

  it("carries each axis' own number format", () => {
    const formats = { [orders.name]: { decimals: 1 } };
    const data = scatterData({ ...spec, format: { compact: false }, formats }, result([]), {});
    expect(data.x.format).toEqual({ compact: false, decimals: 1 });
    expect(data.y.format).toEqual({ compact: false });
  });

  it("is a table when an axis isn't a number", () => {
    expect(buildScatterData({ x: product.name, y: revenue.name }, result([]), {})).toBeNull();
    expect(buildScatterData({ x: orders.name, y: "orders.missing" }, result([]), {})).toBeNull();
  });

  it("is a table past the most points a plot holds", () => {
    const many = Array.from({ length: MAX_POINTS + 1 }, (_, i) => row(`P${String(i)}`, i, i));
    expect(buildScatterData(spec, result(many), {})).toBeNull();
    expect(buildScatterData(spec, result(many.slice(1)), {})).not.toBeNull();
  });

  it("draws more groups than it colors in one color, each named in its point's label", () => {
    const states = Array.from({ length: MAX_GROUPS + 1 }, (_, i) =>
      row(`P${String(i)}`, i, i, `S${String(i)}`),
    );
    const data = scatterData({ ...spec, group: channel.name }, result(states), {});
    expect(data.groups).toEqual([{ key: "g0", label: "Net Revenue", color: "var(--chart-1)" }]);
    expect(data.rows).toHaveLength(MAX_GROUPS + 1);
    expect(data.rows[0]?.["label"]).toBe("P0 · S0");
    const fewer = scatterData({ ...spec, group: channel.name }, result(states.slice(1)), {});
    expect(fewer.groups).toHaveLength(MAX_GROUPS);
  });

  it("adds the tooltip's fields to each point, named and written as the plot sets them", () => {
    const rows = [row("Quilt", 30, 900.5), row("Throw", 10, null)];
    const columns = [product, channel, orders, revenue, { ...orders, name: "orders.units" }];
    const data = scatterData(
      {
        ...spec,
        x: "orders.units",
        y: orders.name,
        tooltip: [revenue.name, channel.name, "orders.missing"],
        labels: { [revenue.name]: "Earned" },
        formats: { [revenue.name]: { decimals: 2 } },
      },
      { ...result(rows.map((r) => ({ ...r, "orders.units": r[orders.name] ?? null }))), columns },
      {},
    );
    expect(data.extras).toEqual([
      { key: "t0", label: "Earned" },
      { key: "t1", label: "Orders Channel" },
    ]);
    expect(data.rows.map((point) => [point["label"], point["t0"], point["t1"]])).toEqual([
      ["Throw", "–", "Online"],
      ["Quilt", "$900.50", "Online"],
    ]);
  });
});
