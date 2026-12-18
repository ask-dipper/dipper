import { describe, expect, it } from "bun:test";
import { decimalsOf } from "@dipper/core/browser";
import {
  columnLabel,
  counted,
  formatCell,
  formatCount,
  formatNumber,
  formatTick,
  monthWords,
  spanWords,
  titleOf,
  utcDateOf,
} from "./format.ts";
import { datesLabel } from "./periods.ts";

const column = { name: "orders.net_revenue", title: "Orders Net Revenue", type: "number" as const };

it("makes readable headers without changing chosen labels", () => {
  const period = { ...column, name: "period_name", title: "period_name" };
  expect(columnLabel(period)).toBe("Period name");
  expect(columnLabel({ ...period, name: "customer_id", title: "customer_id" })).toBe("Customer ID");
  expect(columnLabel({ ...period, shortTitle: "Fiscal_period" })).toBe("Fiscal_period");
});

describe("formatNumber", () => {
  it("follows the model's format", () => {
    expect(formatNumber(12.5, "currency")).toBe("$12.50");
    expect(formatNumber(0.256, "percent")).toBe("25.6%");
    expect(formatNumber(4156.32)).toBe("4,156");
    expect(formatNumber(-1234.567)).toBe("-1,235");
    expect(formatNumber(123.456)).toBe("123.46");
    expect(decimalsOf(undefined, {}, 4156.32)).toBe(0);
    expect(formatNumber(999.996)).toBe("1,000");
    expect(decimalsOf(undefined, {}, 999.996)).toBe(0);
    expect(formatTick(1_234_000, "currency")).toBe("$1.2M");
  });

  it("writes an amount of $100 or more in whole dollars, unless the component sets its decimals", () => {
    expect(formatNumber(99.5, "currency")).toBe("$99.50");
    expect(formatNumber(99.996, "currency")).toBe("$100");
    expect(formatNumber(1234.5, "currency")).toBe("$1,235");
    expect(formatNumber(-41_280.4, "currency")).toBe("-$41,280");
    expect(formatNumber(1234.5, "currency", { decimals: 2 })).toBe("$1,234.50");
    expect(formatNumber(1234.5, undefined, { style: "currency" })).toBe("$1,235");
    expect(decimalsOf("currency", {}, 1234.5)).toBe(0);
    expect(decimalsOf("currency", {}, 12.5)).toBe(2);
  });

  it("writes what a component sets in place of the model's format", () => {
    expect(formatNumber(1234.5, "currency", { decimals: 0 })).toBe("$1,235");
    expect(formatNumber(1234.5, "currency", { style: "number", decimals: 1 })).toBe("1,234.5");
    expect(formatNumber(0.2567, undefined, { style: "percent", decimals: 2 })).toBe("25.67%");
    expect(formatNumber(1200, undefined, { decimals: 2 })).toBe("1,200.00");
  });

  it("shortens thousands, millions, and billions when compact", () => {
    expect(formatNumber(41_200, "currency", { compact: true })).toBe("$41.2K");
    expect(formatNumber(237_720, "number", { compact: true })).toBe("237.7K");
    expect(formatNumber(1_140, "number", { compact: true })).toBe("1.1K");
    expect(formatNumber(1_234_000, undefined, { compact: true, decimals: 2 })).toBe("1.23M");
    expect(formatNumber(2_500_000_000, "currency", { compact: true, decimals: 0 })).toBe("$3B");
    expect(formatNumber(0.25, "percent", { compact: true })).toBe("25%");
  });
});

describe("formatTick", () => {
  it("is compact unless the component says whether to be", () => {
    expect(formatTick(1_500_000, "currency", { decimals: 0 })).toBe("$1.5M");
    expect(formatTick(1_500_000, undefined, { style: "currency" })).toBe("$1.5M");
    expect(formatTick(1_500_000, "currency", { compact: false, decimals: 0 })).toBe("$1,500,000");
    expect(formatTick(1_500_000, "currency", { compact: true, decimals: 2 })).toBe("$1.50M");
  });

  it("writes a round compact amount without a trailing zero", () => {
    expect(formatTick(0, "currency")).toBe("$0");
    expect(formatTick(40_000, "currency")).toBe("$40K");
    expect(formatTick(1_200_000, "currency")).toBe("$1.2M");
  });
});

describe("formatCell", () => {
  it("writes times as days and empty cells as a dash", () => {
    const time = { name: "orders.ordered_at.week", title: "Week", type: "time" as const };
    expect(formatCell("2026-02-23T00:00:00.000", time)).toBe("Feb 23, 2026");
    expect(formatCell(null, column)).toBe("–");
  });

  it("writes a bucket shorter than a day with its time, as Cube gave it on the client's clock", () => {
    const at = (grain: string) => ({
      name: `orders.ordered_at.${grain}`,
      title: "Ordered at",
      type: "time" as const,
    });
    expect(formatCell("2026-11-14T13:30:00.000", at("minute_30"))).toBe("Nov 14, 1:30 PM");
    expect(formatCell("2026-11-14T00:00:00.000", at("hour"))).toBe("Nov 14, 12:00 AM");
    expect(formatCell("2026-11-14T09:07:00.000", at("minute"))).toBe("Nov 14, 9:07 AM");
    expect(formatCell("2026-11-14T00:00:00.000", at("day"))).toBe("Nov 14, 2026");
  });
});

describe("datesLabel", () => {
  it("names a range, one day, an open end, and dates outside a range", () => {
    const periods = [{ first: "2026-09-21", last: "2026-11-15" }];
    expect(datesLabel({ match: "in", periods })).toBe("Sep 21 – Nov 15, 2026");
    expect(
      datesLabel({ match: "in", periods: [{ first: "2026-03-01", last: "2026-03-01" }] }),
    ).toBe("Mar 1, 2026");
    expect(datesLabel({ match: "in", periods: [{ first: "2026-03-01", last: null }] })).toBe(
      "From Mar 1, 2026",
    );
    expect(datesLabel({ match: "not_in", periods })).toBe("Outside Sep 21 – Nov 15, 2026");
  });
});

describe("counted", () => {
  it("writes a count of things with thousands separators, in the singular for one", () => {
    expect(formatCount(1234)).toBe("1,234");
    expect(counted(1, "row")).toBe("1 row");
    expect(counted(0, "row")).toBe("0 rows");
    expect(counted(1234, "row")).toBe("1,234 rows");
    expect(counted(2, "person", "people")).toBe("2 people");
  });
});

describe("days in UTC", () => {
  it("reads a day or an instant's day as midnight UTC", () => {
    expect(utcDateOf("2026-11-02").toISOString()).toBe("2026-11-02T00:00:00.000Z");
    expect(utcDateOf("2026-11-02T18:30:00Z").toISOString()).toBe("2026-11-02T00:00:00.000Z");
  });

  it("writes a month as month and year", () => {
    expect(monthWords("2026-11-01")).toBe("Nov 2026");
    expect(monthWords("2025-01-31T00:00:00.000")).toBe("Jan 2025");
  });

  it.each([
    ["2024-03-03", "2024-03-09", "Mar 3 – 9, 2024"],
    ["2024-03-03", "2024-04-02", "Mar 3 – Apr 2, 2024"],
    ["2023-01-01", "2026-07-21", "Jan 1, 2023 – Jul 21, 2026"],
    ["2025-08-14", "2025-08-14", "Aug 14, 2025"],
  ])("writes the span %s to %s as %s", (from, to, words) => {
    expect(spanWords({ from, to })).toBe(words);
  });
});

describe("titleOf", () => {
  const named = (title: string, shortTitle?: string) => ({
    name: title,
    title,
    ...(shortTitle === undefined ? {} : { shortTitle }),
    type: "number" as const,
  });

  it("joins the columns' labels the way a title reads", () => {
    expect(titleOf([named("Orders Count", "Orders")])).toBe("Orders");
    expect(titleOf([named("Cost of goods sold"), named("Net sales with a cost")])).toBe(
      "Cost of goods sold and net sales with a cost",
    );
    expect(titleOf([named("Net revenue"), named("Returns"), named("Orders")])).toBe(
      "Net revenue, returns, and orders",
    );
  });

  it("keeps a name that starts with an acronym as it is", () => {
    expect(titleOf([named("Orders"), named("AOV")])).toBe("Orders and AOV");
  });

  it("keeps a name with capitals after its first letter as it is", () => {
    expect(titleOf([named("Gross Sales"), named("Net Revenue")])).toBe(
      "Gross Sales and Net Revenue",
    );
    expect(titleOf([named("Net sales"), named("Sessions from Shopify")])).toBe(
      "Net sales and sessions from Shopify",
    );
  });

  it("gives no title without columns", () => {
    expect(titleOf([])).toBeUndefined();
  });
});
