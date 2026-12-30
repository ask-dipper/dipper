import { describe, expect, it } from "bun:test";
import type { Column } from "../cube/schema.ts";
import { csvHeader } from "./csv.ts";

/** A model's field, whose long title Cube starts with its cube's. */
const field = (name: string, title: string, shortTitle: string): Column => ({
  name,
  title,
  shortTitle,
  type: "string",
});

const CHANNEL = field("sales.channel", "Sales Sales channel", "Sales channel");

describe("a CSV's headers", () => {
  it("are the names the table shows", () => {
    const returned: Column = { name: "period_name", title: "period_name", type: "string" };
    expect(csvHeader([CHANNEL, returned], false)).toBe("Sales channel,Period name\r\n");
  });

  it("add the cube's name when two columns share one", () => {
    const columns = [
      CHANNEL,
      field("orders.count", "Orders Count", "Count"),
      field("returns.count", "Returns Count", "Count"),
    ];
    expect(csvHeader(columns, false)).toBe("Sales channel,Orders Count,Returns Count\r\n");
  });

  it("add the field's own name when the long titles match too", () => {
    const columns = [
      field("sales.at.day", "Sales Sold at", "Sold at"),
      field("sales.at.week", "Sales Sold at", "Sold at"),
      // Its short name is what the others would fall back to.
      field("other.sold", "Other Sales Sold at", "Sales Sold at"),
    ];
    expect(csvHeader(columns, false)).toBe(
      "Sales Sold at (sales.at.day),Sales Sold at (sales.at.week),Other Sales Sold at (other.sold)\r\n",
    );
  });

  it("stay apart from the period column of a comparison", () => {
    const period = field("plan.period", "Plan period", "period");
    expect(csvHeader([period], true)).toBe("period,Plan period\r\n");
    expect(csvHeader([period], false)).toBe("period\r\n");
  });
});
