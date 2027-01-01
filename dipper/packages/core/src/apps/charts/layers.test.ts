// A chart's layers (concept/apps.md#chart-layers): where each one's values land on the chart, what
// a forecast adds past its last date, and what the chart says when a layer can't be drawn.
import { describe, expect, it } from "bun:test";
import type { Column, DatasetResult, Layer, SeriesComponent } from "@dipper/contracts";
import { loadedLayers, withLayers, type LayerRead } from "./layers.ts";
import { chartData } from "./series.ts";

const column = (name: string, type: Column["type"], format?: Column["format"]): Column => ({
  ...{ name, title: name, shortTitle: name, type },
  ...(format === undefined ? {} : { format }),
});

function resultOf(columns: Column[], rows: (string | number | null)[][]): DatasetResult {
  return {
    columns,
    current: {
      rows: rows.map((row) =>
        Object.fromEntries(columns.map(({ name }, at) => [name, row[at] ?? null])),
      ),
      dates: null,
      truncated: false,
    },
    comparison: null,
    note: "",
  };
}

const week = (day: string): string => `2026-11-${day}T00:00:00.000`;

const WEEKLY = resultOf(
  [column("orders.ordered_at.week", "time"), column("orders.revenue", "number", "currency")],
  [
    [week("02"), 100],
    [week("09"), 120],
    [week("16"), 110],
  ],
);

const FORECAST = resultOf(
  [
    column("week", "time"),
    column("revenue", "number"),
    column("low", "number"),
    column("high", "number"),
  ],
  [
    ["2026-10-26T00:00:00.000", 90, 80, 100],
    [week("16"), 110, 110, 110],
    [week("23"), 130, 120, 140],
    [week("30"), 135, 118, 152],
  ],
);

const STOCKOUTS = resultOf(
  [column("day", "time"), column("product", "string")],
  [
    [week("11"), "Blue mug"],
    [week("12"), "Red mug"],
  ],
);

const FORECASTED: Layer = {
  dataset: "forecast",
  label: "Forecast",
  line: "revenue",
  band: { low: "low", high: "high" },
};

const DATASETS = {
  weekly: { measures: ["orders.revenue"] },
  forecast: {
    source: "function" as const,
    function: "workspace.forecast",
    tables: { data: "weekly" },
  },
  stockouts: { source: "derived" as const, sql: "SELECT * FROM weekly" },
};

function drawn(
  layers: Layer[],
  reads: Readonly<Record<string, LayerRead>> = {},
  main: DatasetResult = WEEKLY,
) {
  const chart: SeriesComponent = {
    ...{ id: "trend", type: "line", dataset: "weekly", y: ["orders.revenue"] },
    layers,
  };
  const all: Readonly<Record<string, LayerRead>> = {
    ...{ weekly: main, forecast: FORECAST, stockouts: STOCKOUTS },
    ...reads,
  };
  const loaded = loadedLayers(chart, DATASETS, (name) => all[name]);
  return withLayers(chartData(chart, main, {}), loaded);
}

describe("a chart's layers", () => {
  it("draws a forecast on the chart's dates and past its last, and never before its first", () => {
    const data = drawn([FORECASTED]);
    expect(
      data?.rows.map((row) => [
        ...[row["label"], row["s0"], row["layer0"]],
        ...[row["layer0_low"], row["layer0_high"]],
      ]),
    ).toEqual([
      ["Nov 2, 2026", 100, undefined, undefined, undefined],
      ["Nov 9, 2026", 120, undefined, undefined, undefined],
      ["Nov 16, 2026", 110, 110, 110, 110],
      ["Nov 23, 2026", undefined, 130, 120, 140],
      ["Nov 30, 2026", undefined, 135, 118, 152],
    ]);
    expect(data?.gaps).toEqual([]);
  });

  it("says which layer is a function's, and writes its numbers as the chart's when it has no format", () => {
    const data = drawn([FORECASTED, { dataset: "stockouts", label: "Out", markers: "product" }]);
    expect(data?.layers).toMatchObject([
      {
        label: "Forecast",
        ungoverned: true,
        column: { format: "currency" },
        color: "var(--chart-1)",
      },
      {
        ...{ label: "Out", ungoverned: false, line: false, band: false },
        markers: [
          { day: "2026-11-11", text: "Blue mug" },
          { day: "2026-11-12", text: "Red mug" },
        ],
      },
    ]);
    // Marked dates add no rows of their own.
    expect(drawn([{ dataset: "stockouts", label: "Out", markers: "product" }])?.rows).toHaveLength(
      3,
    );
  });

  it("lines up with categories by name, and says how many it can't place", () => {
    const channels = resultOf(
      [column("channel", "string"), column("orders.revenue", "number")],
      [
        ["Web", 10],
        ["Store", 5],
      ],
    );
    const goals = resultOf(
      [column("goal", "number"), column("place", "string")],
      [
        [7, "Store"],
        [9, "Web"],
        [1, "Fair"],
      ],
    );
    const data = drawn(
      [{ dataset: "forecast", label: "Goal", line: "goal" }],
      { forecast: goals },
      channels,
    );
    expect(data?.rows.map((row) => row["layer0"])).toEqual([9, 7]);
    expect(data?.gaps).toEqual([
      "1 of Goal's rows aren't at one of this chart's categories, so they aren't drawn.",
    ]);
  });

  it("leaves out a layer it can't draw, says why, and keeps the chart as it was", () => {
    const gapsOf = (layer: Partial<Layer>, read: LayerRead = FORECAST) => {
      const data = drawn([{ ...FORECASTED, ...layer }], { forecast: read });
      expect(data?.rows).toHaveLength(3);
      expect(data?.layers).toEqual([]);
      return data?.gaps;
    };
    expect(gapsOf({}, { problem: "The function failed." })).toEqual([
      "Forecast isn't drawn: The function failed.",
    ]);
    expect(gapsOf({ line: "sales" })).toEqual([
      "Forecast isn't drawn: its data has no sales. Its columns are: week, revenue, low, high.",
    ]);
    expect(gapsOf({ line: "week" })).toEqual(["Forecast isn't drawn: week isn't a number."]);
    const twice = { ...FORECAST, current: { ...FORECAST.current } };
    twice.current.rows = [...FORECAST.current.rows, ...FORECAST.current.rows];
    expect(gapsOf({}, twice)).toEqual(["Forecast isn't drawn: it has several rows for one week."]);
  });

  it("says when none of a layer is on the chart, and waits for one still loading", () => {
    const old = resultOf(FORECAST.columns, [["2025-01-06T00:00:00.000", 1, 1, 1]]);
    expect(drawn([FORECASTED], { forecast: old })?.gaps).toEqual([
      "Forecast has no values at this chart's dates.",
    ]);
    const chart: SeriesComponent = {
      ...{ id: "trend", type: "line", dataset: "weekly", y: ["orders.revenue"] },
      layers: [FORECASTED],
    };
    expect(loadedLayers(chart, DATASETS, () => undefined)).toEqual([]);
  });
});
