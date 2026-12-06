import { describe, expect, it } from "vitest";
import { datasetGrouping, datasetInputs, datasetsRead, inputsRead, membersRead } from "./reads.ts";
import type { Dataset } from "@dipper/contracts";

describe("datasetInputs", () => {
  it("names the date input and every input a filter reads, once each", () => {
    const dataset = {
      measures: ["orders.count"],
      timeDimension: { dimension: "orders.ordered_at", dateRange: "$range" },
      filters: [
        { member: "orders.channel", operator: "equals" as const, values: ["$channel", "web"] },
        {
          member: "orders.ordered_at",
          operator: "inDateRange" as const,
          values: ["$range.start", "$range.end"],
        },
      ],
    };
    expect(datasetInputs(dataset)).toEqual(["range", "channel"]);
  });
});

describe("datasetGrouping", () => {
  it("groups by the dimensions, then the time dimension when it has a granularity", () => {
    const dataset = {
      measures: ["orders.count"],
      dimensions: ["orders.channel"],
      timeDimension: { dimension: "orders.ordered_at", granularity: "week" as const },
    };
    expect(datasetGrouping(dataset)).toEqual(["orders.channel", "orders.ordered_at"]);
  });
});

describe("a derived dataset", () => {
  const datasets: Record<string, Dataset> = {
    revenue: {
      measures: ["orders.net_revenue"],
      dimensions: ["orders.channel"],
      timeDimension: { dimension: "orders.ordered_at", dateRange: "$range" },
    },
    costs: {
      measures: ["orders.cogs"],
      filters: [
        { and: [{ or: [{ member: "orders.channel", operator: "equals", values: ["$channel"] }] }] },
      ],
    },
    margin: {
      source: "derived",
      sql: "SELECT orders_net_revenue - $floor AS margin, '$quoted' AS text FROM revenue -- $comment",
    },
    best: { source: "derived", sql: "SELECT max(margin) AS best FROM margin, costs" },
    unread: { measures: ["orders.count"] },
  };

  it("reads the inputs its SQL names, outside text and comments", () => {
    expect(datasetInputs(datasets["margin"] ?? {})).toEqual(["floor"]);
  });

  it("has no grouping of its own, since its columns come from its SQL", () => {
    expect(datasetGrouping(datasets["margin"] ?? {})).toEqual([]);
  });

  it("also depends on the inputs the datasets it reads depend on", () => {
    expect(inputsRead(datasets, "revenue")).toEqual(["range"]);
    expect(inputsRead(datasets, "margin")).toEqual(["floor", "range"]);
    expect(inputsRead(datasets, "best")).toEqual(["channel", "floor", "range"]);
  });

  it("reads the members of the Cube datasets under it, each once", () => {
    expect(membersRead(datasets, "best")).toEqual([
      "orders.cogs",
      "orders.channel",
      "orders.net_revenue",
      "orders.ordered_at",
    ]);
    expect(membersRead(datasets, "unread")).toEqual(["orders.count"]);
  });

  it("names the datasets it reads, through derived datasets, in the order they are declared", () => {
    expect(datasetsRead(datasets, "best")).toEqual(["revenue", "costs", "margin"]);
    expect(datasetsRead(datasets, "margin")).toEqual(["revenue"]);
    expect(datasetsRead(datasets, "unread")).toEqual([]);
  });
});
