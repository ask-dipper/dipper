import { expect, it } from "bun:test";
import { mapChart, prepareMap as prepare, type MapComponent } from "./map.ts";
import type { DatasetResult } from "../result.ts";

const prepareMap = (c: MapComponent, input: DatasetResult) =>
  prepare(c, input, new Set(["31080", "35620"]));
const chart: MapComponent = {
  id: "markets",
  type: "map",
  dataset: "orders",
  metro: "code",
  value: "orders",
  population: "residents",
};
const first = { code: "31080", orders: 20, residents: 100 };
const second = { code: "35620", orders: 20, residents: 300 };
function result(rows: DatasetResult["current"]["rows"], truncated = false): DatasetResult {
  return {
    columns: ["code", "orders", "residents"].map((name) => ({
      name,
      title: name,
      type: name === "code" ? "string" : "number",
    })),
    current: { rows, dates: null, truncated },
    comparison: null,
    note: null,
  };
}

it("binds any numeric measure to one geographic field in apps and chat", () => {
  const base = { id: "rev", type: "map", dataset: "regional", value: "orders" } as const;
  for (const [geography, code] of [
    ["geo_states.state_code", "NY"],
    ["geo_counties.county_code", "01001"],
    ["geo_cities.city_code", "3651000"],
    ["geo.metro_code", "31080"],
  ] as const) {
    const c = { ...base, geography };
    const data = result([{ [geography]: code, orders: -40 }]);
    data.columns[0] = { name: geography, title: "Area", type: "string" };
    const binding = mapChart.bind(c);
    expect(binding.fieldProblems).toEqual([]);
    expect(binding.fields).toEqual([geography, "orders"]);
    expect(binding.answer).toEqual({ type: "map", value: "orders", geography });
    expect(prepare(c, data, new Set<string>([code]))).toMatchObject({
      markets: [{ code, value: -40 }],
    });
  }
  expect(mapChart.bind(base).fieldProblems).not.toHaveLength(0);
  expect(mapChart.bind({ ...chart, geography: "code" }).fieldProblems).not.toHaveLength(0);
  expect(mapChart.bind({ ...base, geography: "region" }).fieldProblems).not.toHaveLength(0);
  expect(mapChart.bind({ ...base, geography: "region", level: "state" }).fieldProblems).toEqual([]);
});
it("indexes standalone county maps across the whole returned set, not each state", () => {
  const c = {
    id: "counties",
    type: "map",
    dataset: "all",
    geography: "code",
    level: "county",
    value: "orders",
    population: "residents",
  } as const;
  expect(
    prepare(
      c,
      result([
        { ...first, code: "01001" },
        { ...second, code: "06001" },
      ]),
      new Set(["01001", "06001"]),
    ),
  ).toMatchObject({
    markets: [
      { code: "01001", score: 2 },
      { code: "06001", score: 2 / 3 },
    ],
  });
});
it("checks each layer independently and compares counties only within their own state", () => {
  const codes = new Set(["CA", "06001", "06003", "01001"]);
  const states = result([{ ...first, code: "CA" }]);
  expect(prepare(chart, states, codes, "state")).toMatchObject({
    markets: [{ code: "CA", score: 1 }],
  });
  expect(prepare(chart, states, codes, "county")).toHaveProperty("problem");
  const counties = result([
    { ...first, code: "06001" },
    { ...second, code: "06003" },
    { ...second, code: "01001", orders: 900 },
  ]);
  expect(prepare(chart, counties, codes, "county", "06")).toMatchObject({
    markets: [
      { code: "06001", score: 2 },
      { code: "06003", score: 2 / 3 },
    ],
  });
  expect(prepare(chart, counties, codes, "county", "01")).toMatchObject({
    markets: [{ code: "01001", score: 1 }],
  });
  expect(
    prepare(
      chart,
      { ...counties, current: { ...counties.current, truncated: true } },
      codes,
      "county",
      "06",
    ),
  ).toHaveProperty("problem");
});
it("compares each rate with the population-weighted rate of matched markets", () => {
  const data = prepareMap(
    chart,
    result([first, second, { code: null, orders: 40, residents: null }]),
  );
  expect(data).toMatchObject({
    unmatched: 1,
    markets: [
      { code: "31080", score: 2 },
      { code: "35620", score: 2 / 3 },
    ],
  });
});
it("distinguishes zero sales from a missing metro and can plot raw values", () => {
  const raw: MapComponent = {
    id: "sales",
    type: "map",
    dataset: "orders",
    metro: "code",
    value: "orders",
  };
  expect(prepareMap(raw, result([first, { ...second, orders: 0 }]))).toMatchObject({
    markets: [{ score: 20 }, { score: 0 }],
  });
  expect(prepareMap(chart, result([]))).toMatchObject({ markets: [] });
});
it("validates extra metrics and carries the comparison settings to chat", () => {
  const extra = { ...chart, metrics: ["sales"], sidebar: false };
  const data = result([{ ...first, sales: 150 }]);
  expect(prepareMap(extra, data)).toHaveProperty("problem");
  const columns: DatasetResult["columns"] = [
    ...data.columns,
    { name: "sales", title: "Revenue", type: "number" },
  ];
  expect(prepareMap(extra, { ...data, columns })).toMatchObject({ markets: [{ extra: [150] }] });
  expect(mapChart.bind(extra).answer).toMatchObject({ metrics: ["sales"], sidebar: false });
  expect(mapChart.bind({ ...chart, metrics: ["orders"] }).fieldProblems).not.toHaveLength(0);
});
it("rejects extra breakdowns before querying while allowing metro attributes", () => {
  const { datasetProblems } = mapChart.bind({
    ...chart,
    metro: "geo.metro_code",
    population: "geo.population_2024",
  });
  const grouped = {
    grouping: ["geo.metro_code", "geo.metro", "geo.population_2024", "geo.population_2020"],
    measures: ["orders"],
    filtered: [],
  };
  expect(datasetProblems(grouped)).toEqual([]);
  expect(datasetProblems({ ...grouped, time: "orders.date" })).not.toEqual([]);
  expect(
    datasetProblems({ ...grouped, grouping: [...grouped.grouping, "orders.channel"] }),
  ).not.toEqual([]);
  expect(datasetProblems({ ...grouped, grouping: ["geo.metro"] })).not.toEqual([]);
});
it("refuses repeat metros, truncated benchmarks and unusable rates", () => {
  for (const input of [
    result([first, first]),
    result([{ ...first, code: "99999" }]),
    result([{ ...first, code: null }]),
    result([first], true),
    result([{ ...first, residents: 0 }]),
    result([{ ...first, orders: null }]),
    result([{ ...first, orders: 0 }]),
  ]) {
    expect(prepareMap(chart, input)).toHaveProperty("problem");
  }
});
