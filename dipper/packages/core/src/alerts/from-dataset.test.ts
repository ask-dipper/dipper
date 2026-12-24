import { describe, expect, it } from "bun:test";
import type { App } from "@dipper/contracts";
import { alertQueryOf } from "./from-dataset.ts";

interface MemberFilter {
  member: string;
  operator: "equals" | "afterOrOnDate" | "beforeDate";
  values: string[];
}

const appWith = (filters: MemberFilter[], grouped = false): App => ({
  id: "sales",
  title: "Sales",
  inputs: {
    range: {
      type: "date_range",
      default: { operator: "in_last", count: 7, unit: "day", completed: true },
    },
    channel: { type: "select", options: ["web", "pos"], default: "web" },
  },
  datasets: {
    totals: { measures: ["orders.net"], filters: grouped ? [{ and: filters }] : filters },
  },
  layout: [],
});
const onChannel: MemberFilter = {
  member: "orders.channel",
  operator: "equals",
  values: ["$channel"],
};
const onDates: MemberFilter[] = [
  { member: "orders.ordered_at", operator: "afterOrOnDate", values: ["$range.start"] },
  { member: "orders.ordered_at", operator: "beforeDate", values: ["$range.end"] },
];

describe("an alert from a dataset that filters on a date input's days", () => {
  it.each([
    ["beside other filters", false],
    ["inside a group", true],
  ])("is refused, not left to check all time: %s", (_where, grouped) => {
    const app = appWith([onChannel, ...onDates], grouped);
    expect(() => alertQueryOf(app, "totals", {}, "monday")).toThrow(
      "Dataset totals limits its dates with a filter on $range.start",
    );
  });

  it("starts when the page shows all dates, as the page drops the filter too", () => {
    const query = alertQueryOf(
      appWith([onChannel, ...onDates]),
      "totals",
      { range: null },
      "monday",
    );
    expect(query).toEqual({
      measures: ["orders.net"],
      filters: [{ member: "orders.channel", operator: "equals", values: ["web"] }],
    });
  });
});
