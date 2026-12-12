import { Value } from "typebox/value";
import { describe, expect, it } from "bun:test";
import { boundOf, kpi, scatter as scatterKind } from "@dipper/contracts";

describe("a KPI's direction", () => {
  const card = { id: "k", type: "kpi", dataset: "basket_total", field: "basket_total" };

  it("is higher or lower, for a column the model gives none", () => {
    expect(Value.Check(kpi.schema, card)).toBe(true);
    expect(Value.Check(kpi.schema, { ...card, better: "lower" })).toBe(true);
    expect(Value.Check(kpi.schema, { ...card, better: "up" })).toBe(false);
  });
});

describe("how a component reads its dataset", () => {
  const columns = [
    { name: "sales.channel", title: "Channel", type: "string" as const },
    { name: "sales.net_revenue", title: "Net revenue", type: "number" as const },
  ];

  it("a chart with no x shows its groups before its measures", () => {
    const bound = boundOf({ id: "c", type: "bar", dataset: "d", y: ["sales.net_revenue"] });
    expect(bound.fields).toEqual(["sales.net_revenue"]);
    expect(bound.shown(columns)).toEqual(["sales.channel", "sales.net_revenue"]);
  });

  const daily = [
    { name: "sales.happened_at.day", title: "Happened at", type: "time" as const },
    ...columns,
  ];

  it("a chart's x over time is the column its dataset buckets it into", () => {
    const fields = { dataset: "d", x: "sales.happened_at" };
    const line = boundOf({ id: "c", type: "line", ...fields, y: ["sales.net_revenue"] });
    expect(line.shown(daily)).toEqual(["sales.happened_at.day", "sales.net_revenue"]);
    const measures = { bars: ["sales.net_revenue"], lines: ["sales.orders"] };
    const both = boundOf({ id: "c", type: "combo", ...fields, ...measures });
    expect(both.shown(daily)).toEqual([
      "sales.happened_at.day",
      "sales.net_revenue",
      "sales.orders",
    ]);
  });

  it("a chart's x that no column matches stays as named, so a check can say it is missing", () => {
    const bound = boundOf({
      id: "c",
      type: "line",
      dataset: "d",
      x: "sales.happened",
      y: ["sales.net_revenue"],
    });
    expect(bound.shown(daily)).toEqual(["sales.happened", "sales.net_revenue"]);
  });

  it("a scatter plot's group over time is the column its dataset buckets it into", () => {
    const bound = boundOf({
      id: "s",
      type: "scatter",
      dataset: "d",
      x: "sales.orders",
      y: "sales.net_revenue",
      group: "sales.happened_at",
    });
    expect(bound.shown(daily)).toEqual([
      "sales.orders",
      "sales.net_revenue",
      "sales.happened_at.day",
    ]);
  });

  it("binds all five Sankey fields and copies only answer settings", () => {
    const answer = {
      type: "sankey" as const,
      stages: ["First", "Second", "Third"],
      source_stage: "pairs.a",
      source: "pairs.b",
      target_stage: "pairs.c",
      target: "pairs.d",
      value: "pairs.n",
      title: "Basket paths",
      unit: "color pairs",
    };
    const bound = boundOf({
      ...answer,
      id: "flow",
      dataset: "pairs",
      formats: { "pairs.a": { decimals: 0 } },
      labels: { "pairs.b": "Color" },
    });
    expect(bound.fields).toEqual(["pairs.a", "pairs.b", "pairs.c", "pairs.d", "pairs.n"]);
    expect(bound.shown([])).toEqual(bound.fields);
    expect(bound.answer).toEqual(answer);
    expect(bound.fieldProblems).toEqual([
      "flow sets a format for pairs.a, which it doesn't show. It shows: pairs.n.",
      "flow sets a label for pairs.b, which it doesn't show. It shows: pairs.n.",
    ]);
  });
  it("a table that names no columns shows them all", () => {
    const bound = boundOf({ id: "t", type: "table", dataset: "d" });
    expect(bound.shown(columns)).toEqual(["sales.channel", "sales.net_revenue"]);
  });

  it("a table names the columns its totals and cells are set for, so a typo isn't silent", () => {
    const bound = boundOf({
      id: "t",
      type: "table",
      dataset: "d",
      totals: { "sales.net_revenue": "sum" },
      cells: { "sales.aov": { show: "bar" } },
    });
    expect(bound.fields).toEqual(["sales.net_revenue", "sales.aov"]);
    expect(bound.shown(columns)).toEqual(["sales.channel", "sales.net_revenue"]);
  });

  it("gives the component as an answer has it, without its place or formats", () => {
    const bound = boundOf({
      id: "c",
      type: "line",
      dataset: "d",
      at: { x: 0, y: 0, w: 6, h: 12 },
      x: "sales.week",
      y: ["sales.net_revenue"],
      title: "Revenue",
      format: { decimals: 0 },
    });
    expect(bound.answer).toEqual({
      type: "line",
      x: "sales.week",
      y: ["sales.net_revenue"],
      title: "Revenue",
    });
  });

  it("refuses a format for a field the component doesn't show", () => {
    const bound = boundOf({
      id: "c",
      type: "bar",
      dataset: "d",
      y: ["sales.net_revenue"],
      formats: { "sales.orders": { decimals: 0 } },
    });
    expect(bound.fieldProblems).toEqual([
      "c sets a format for sales.orders, which it doesn't show. It shows: sales.net_revenue.",
    ]);
  });

  it("refuses what a table sets for a column it doesn't show, and takes it all with no columns", () => {
    const table = {
      id: "t",
      type: "table" as const,
      dataset: "d",
      totals: { "sales.aov": "sum" as const },
      highlight: [
        {
          when: { field: "sales.aov", op: "gt" as const, value: 1 },
          cell: "sales.aov",
          color: "bad" as const,
        },
      ],
      labels: { "sales.aov": "AOV" },
    };
    expect(boundOf({ ...table, columns: ["sales.channel"] }).fieldProblems).toEqual([
      "t totals sales.aov, which it doesn't show. It shows: sales.channel.",
      "t highlights the cell sales.aov, which it doesn't show. It shows: sales.channel.",
      "t labels sales.aov, which it doesn't show. It shows: sales.channel.",
    ]);
    expect(boundOf(table).fieldProblems).toEqual([]);
  });

  it("refuses a label for a measure the chart doesn't draw", () => {
    const bound = boundOf({
      id: "c",
      type: "line",
      dataset: "d",
      y: ["sales.net_revenue"],
      labels: { "sales.orders": "Orders" },
    });
    expect(bound.fieldProblems).toEqual([
      "c sets a label for sales.orders, which it doesn't show. It shows: sales.net_revenue.",
    ]);
  });

  it("carries horizontal bars into an answer, and leaves it out when not set", () => {
    const bar = { id: "c", type: "bar" as const, dataset: "d", y: ["sales.net_revenue"] };
    expect(boundOf({ ...bar, horizontal: true }).answer).toEqual({
      type: "bar",
      y: ["sales.net_revenue"],
      horizontal: true,
    });
    expect(boundOf(bar).answer).toEqual({ type: "bar", y: ["sales.net_revenue"] });
  });

  describe("a line chart's right axis", () => {
    const line = {
      id: "c",
      type: "line" as const,
      dataset: "d",
      y: ["sales.net_revenue", "sales.return_rate"],
    };

    it("takes some of the chart's measures, and carries them into an answer", () => {
      const bound = boundOf({ ...line, right: ["sales.return_rate"] });
      expect(bound.fieldProblems).toEqual([]);
      expect(bound.answer).toEqual({
        type: "line",
        y: ["sales.net_revenue", "sales.return_rate"],
        right: ["sales.return_rate"],
      });
    });

    it.each(["bar", "stacked_bar", "area", "stacked_area"] as const)(
      "is refused on a %s chart",
      (type) => {
        expect(boundOf({ ...line, type, right: ["sales.return_rate"] }).fieldProblems).toEqual([
          `c is a ${type} chart, which has one axis. Make it a line chart, or remove right.`,
        ]);
      },
    );

    it("names only measures the chart draws", () => {
      expect(boundOf({ ...line, right: ["sales.orders"] }).fieldProblems).toEqual([
        "c's right must name measures in its y: sales.orders.",
      ]);
    });

    it("leaves at least one measure on the left axis", () => {
      expect(boundOf({ ...line, right: [...line.y] }).fieldProblems).toEqual([
        "c puts every measure on the right axis. Leave at least one of its y out of right.",
      ]);
    });

    it("is refused reference lines, which it doesn't draw yet", () => {
      const bound = boundOf({
        ...line,
        right: ["sales.return_rate"],
        reference_lines: [{ value: 1 }],
      });
      expect(bound.fieldProblems).toEqual([
        "c has a right axis, which draws no reference lines yet. Remove right, or its reference_lines.",
      ]);
    });
  });

  const scatter = {
    id: "s",
    type: "scatter" as const,
    dataset: "d",
    x: "sales.orders",
    y: "sales.net_revenue",
  };

  it("a scatter plot reads its two axes and its group, and answers with them", () => {
    const bound = boundOf({ ...scatter, group: "sales.channel", title: "Orders and revenue" });
    expect(bound.fields).toEqual(["sales.orders", "sales.net_revenue", "sales.channel"]);
    expect(bound.shown(columns)).toEqual(bound.fields);
    expect(bound.answer).toEqual({
      type: "scatter",
      x: "sales.orders",
      y: "sales.net_revenue",
      group: "sales.channel",
      title: "Orders and revenue",
    });
  });

  it("a scatter plot needs two different axes, and a group its dataset groups by", () => {
    const dataset = {
      grouping: ["sales.sku"],
      measures: ["sales.orders", "sales.net_revenue"],
      filtered: [],
    };
    expect(boundOf(scatter).datasetProblems(dataset)).toEqual([]);
    expect(boundOf({ ...scatter, y: scatter.x }).datasetProblems(dataset)).toEqual([
      "s's x and y must be two different fields.",
    ]);
    expect(boundOf({ ...scatter, group: "sales.orders" }).datasetProblems(dataset)).toEqual([
      "s's group must name a grouping dimension in dataset d.",
    ]);
  });

  it("a scatter plot's reference lines and trendline stay out of its answer", () => {
    const bound = boundOf({
      ...scatter,
      reference_lines: { x: [{ how: "median" }], y: [{ value: 500, label: "Target" }] },
      trendline: { how: "linear" },
    });
    expect(bound.fieldProblems).toEqual([]);
    expect(bound.answer).toEqual({ type: "scatter", x: "sales.orders", y: "sales.net_revenue" });
  });

  it("a scatter plot's axes are each linear or logarithmic", () => {
    expect(Value.Check(scatterKind.schema, { ...scatter, y_scale: "log" })).toBe(true);
    expect(Value.Check(scatterKind.schema, { ...scatter, y_scale: "sqrt" })).toBe(false);
    expect(boundOf({ ...scatter, x_scale: "log", y_scale: "log" }).fieldProblems).toEqual([]);
    expect(Value.Check(scatterKind.schema, { ...scatter, x_scale: "log" })).toBe(true);
    expect(Value.Check(scatterKind.schema, { ...scatter, x_scale: "linear" })).toBe(true);
    expect(Value.Check(scatterKind.schema, { ...scatter, x_scale: "sqrt" })).toBe(false);
    const bound = boundOf({ ...scatter, x_scale: "log" });
    expect(bound.fieldProblems).toEqual([]);
    // How it is spaced is the app's, as its reference lines are.
    expect(bound.answer).toEqual({ type: "scatter", x: "sales.orders", y: "sales.net_revenue" });
  });

  it("a scatter plot's logarithmic x axis takes no reference line at or below zero", () => {
    const lines = { x: [{ value: 0 }, { value: 40 }, { how: "median" as const }] };
    expect(boundOf({ ...scatter, reference_lines: lines }).fieldProblems).toEqual([]);
    expect(boundOf({ ...scatter, x_scale: "log", reference_lines: lines }).fieldProblems).toEqual([
      "s's x axis is logarithmic, which has no place for a reference line at 0. Set a value above zero, or remove x_scale.",
    ]);
    // Each axis is its own.
    const under = { y: [{ value: -5 }] };
    expect(boundOf({ ...scatter, x_scale: "log", reference_lines: under }).fieldProblems).toEqual(
      [],
    );
    expect(boundOf({ ...scatter, y_scale: "log", reference_lines: under }).fieldProblems).toEqual([
      "s's y axis is logarithmic, which has no place for a reference line at -5. Set a value above zero, or remove y_scale.",
    ]);
  });

  it("a scatter plot names its two axes, and refuses a label for a field it doesn't draw", () => {
    const labels = { "sales.orders": "Orders", "sales.net_revenue": "Revenue" };
    expect(boundOf({ ...scatter, labels }).fieldProblems).toEqual([]);
    expect(boundOf({ ...scatter, labels: { "sales.aov": "AOV" } }).fieldProblems).toEqual([
      "s sets a label for sales.aov, which it doesn't show. It shows: sales.orders, sales.net_revenue.",
    ]);
  });

  it("a scatter plot reads the fields its tooltip adds, and names and formats them", () => {
    const bound = boundOf({
      ...scatter,
      group: "sales.happened_at",
      tooltip: ["sales.sku", "sales.aov"],
      labels: { "sales.aov": "AOV" },
      formats: { "sales.aov": { decimals: 2 } },
    });
    expect(bound.fields).toEqual([
      "sales.orders",
      "sales.net_revenue",
      "sales.happened_at",
      "sales.sku",
      "sales.aov",
    ]);
    expect(bound.shown(daily)).toEqual([
      "sales.orders",
      "sales.net_revenue",
      "sales.happened_at.day",
      "sales.sku",
      "sales.aov",
    ]);
    expect(bound.fieldProblems).toEqual([]);
    expect(bound.answer).toEqual({
      type: "scatter",
      x: "sales.orders",
      y: "sales.net_revenue",
      group: "sales.happened_at",
    });
  });

  it("a scatter plot with no group names its one series apart from its y axis", () => {
    expect(boundOf({ ...scatter, series_label: "Products" }).fieldProblems).toEqual([]);
    expect(
      boundOf({ ...scatter, group: "sales.happened_at", series_label: "Products" }).fieldProblems,
    ).toEqual([
      "s's series_label names the one series a plot with no group draws. With a group its series are the group's values: remove series_label.",
    ]);
  });

  it("a scatter plot's tooltip adds neither an axis nor a field twice", () => {
    expect(
      boundOf({ ...scatter, tooltip: ["sales.orders", "sales.sku", "sales.sku"] }).fieldProblems,
    ).toEqual([
      "s's tooltip already shows sales.orders, its x. Remove it from tooltip.",
      "s's tooltip names sales.sku more than once.",
    ]);
  });

  it("a scatter plot's trendline takes a window only as a moving average", () => {
    expect(
      boundOf({ ...scatter, trendline: { how: "exponential", window: 3 } }).fieldProblems,
    ).toEqual([
      "s's exponential trendline has no window. Remove window, or make it a moving_average.",
    ]);
  });

  it("a scatter plot can't be read when an axis isn't a number", () => {
    const bound = boundOf({ ...scatter, x: "sales.channel" });
    expect(bound.unreadable?.(columns)).toEqual(["s's x, sales.channel, isn't a number."]);
    expect(boundOf({ ...scatter, x: "sales.missing" }).unreadable?.(columns)).toEqual([]);
    expect(boundOf({ id: "t", type: "table", dataset: "d" }).unreadable).toBeUndefined();
  });
});
