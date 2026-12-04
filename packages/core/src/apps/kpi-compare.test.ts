import { describe, expect, it } from "vitest";
import { comparedValue, compareDataset, compareSource } from "./kinds/kpi.ts";
import { compareProblems } from "./kpi-compare.ts";
import type { App, Component } from "./schema.ts";

type Kpi = Extract<Component, { type: "kpi" }>;

const kpiWith = (compare: Kpi["compare"], field = "orders.net_revenue"): Kpi => ({
  id: "rev",
  type: "kpi",
  dataset: "pace",
  field,
  ...(compare === undefined ? {} : { compare }),
});

const appWith = (component: Kpi): App => ({
  id: "pacing",
  title: "Pacing",
  datasets: {
    pace: { measures: ["orders.net_revenue", "orders.budget"], dimensions: ["orders.channel"] },
    targets: { source: "derived", sql: "SELECT 1 AS goal" },
  },
  layout: [{ ...component, at: { x: 0, y: 0, w: 4, h: 8 } }],
});

const problems = (compare: Kpi["compare"]): string[] => compareProblems(appWith(kpiWith(compare)));

describe("compareSource", () => {
  it("is nothing for a KPI that compares periods", () => {
    expect(compareSource(kpiWith(undefined))).toBeUndefined();
    expect(compareDataset(kpiWith(undefined))).toBeUndefined();
  });

  it("reads another column of the KPI's own row", () => {
    const component = kpiWith({ label: "budget", field: "orders.budget" });
    expect(compareSource(component)).toEqual({ dataset: "pace", field: "orders.budget", row: 0 });
    expect(compareDataset(component)).toBe("pace");
  });

  it("reads another dataset's number", () => {
    const component = kpiWith({ label: "goal", dataset: "targets", field: "goal" });
    expect(compareSource(component)).toEqual({ dataset: "targets", field: "goal", row: 0 });
    expect(compareDataset(component)).toBe("targets");
  });

  it("holds a fixed number, which reads no dataset", () => {
    const component = kpiWith({ label: "target", value: 500 });
    expect(compareSource(component)).toEqual({ value: 500 });
    expect(compareDataset(component)).toBeUndefined();
  });
});

describe("comparedValue", () => {
  const rows = [
    { "orders.net_revenue": 1200, "orders.budget": 1000 },
    { "orders.net_revenue": 900, "orders.budget": null },
  ];

  it("takes the cell the source names", () => {
    expect(comparedValue({ dataset: "pace", field: "orders.budget", row: 0 }, rows)).toBe(1000);
    expect(comparedValue({ dataset: "pace", field: "orders.net_revenue", row: 1 }, rows)).toBe(900);
  });

  it("is null where the row is missing or has no number", () => {
    expect(comparedValue({ dataset: "pace", field: "orders.budget", row: 1 }, rows)).toBeNull();
    expect(comparedValue({ dataset: "pace", field: "orders.budget", row: 5 }, rows)).toBeNull();
    expect(comparedValue({ dataset: "pace", field: "nope", row: 0 }, rows)).toBeNull();
  });

  it("takes a fixed number as it is", () => {
    expect(comparedValue({ value: 500 }, [])).toBe(500);
  });
});

describe("compareProblems", () => {
  it("accepts a column, a row, another dataset, and a fixed number", () => {
    expect(problems({ label: "budget", field: "orders.budget" })).toEqual([]);
    expect(problems({ label: "the week before", row: 2 })).toEqual([]);
    expect(problems({ label: "goal", dataset: "targets", field: "goal" })).toEqual([]);
    expect(problems({ label: "target", value: 500 })).toEqual([]);
    expect(problems(undefined)).toEqual([]);
  });

  it("needs something to compare with", () => {
    expect(problems({ label: "budget" })).toEqual([
      "rev's compare needs a field, a dataset, a row, or a value to say what the number is compared with.",
    ]);
  });

  it("takes a fixed number alone", () => {
    expect(problems({ label: "target", value: 500, row: 2 })).toEqual([
      "rev's compare has a value, so it takes no field, dataset, or row.",
    ]);
  });

  it("refuses a dataset the app doesn't declare", () => {
    expect(problems({ label: "goal", dataset: "goals" })).toEqual([
      "rev's compare reads dataset goals, which the app doesn't declare.",
    ]);
  });

  it("refuses a column a Cube dataset doesn't have", () => {
    expect(problems({ label: "plan", field: "orders.plan" })).toEqual([
      "rev's compare reads orders.plan, which dataset pace doesn't have.",
    ]);
  });

  it("refuses a comparison with the KPI's own number", () => {
    expect(problems({ label: "itself", dataset: "pace", row: 1 })).toEqual([
      "rev's compare reads the KPI's own number, so there is nothing to compare.",
    ]);
  });
});
