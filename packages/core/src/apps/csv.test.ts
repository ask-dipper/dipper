import { describe, expect, it } from "bun:test";
import type { Column } from "../cube/schema.ts";
import { csvHeader, csvRows } from "./csv.ts";

const columns: Column[] = [
  { name: "orders.channel", title: "Orders Channel", type: "string" },
  { name: "orders.net_revenue", title: "Orders Net Revenue", type: "number" },
];

describe("csvHeader and csvRows", () => {
  it("write a header of column titles, then one line per row", () => {
    const rows = [
      { "orders.channel": "online", "orders.net_revenue": 200.5 },
      { "orders.channel": null, "orders.net_revenue": 0 },
    ];
    expect(csvHeader(columns, false) + csvRows(columns, rows, undefined)).toBe(
      "Orders Channel,Orders Net Revenue\r\nonline,200.5\r\n,0\r\n",
    );
  });

  it("quote commas, quotes, and line breaks", () => {
    const rows = [{ "orders.channel": 'say "hi", then\nleave', "orders.net_revenue": 1 }];
    expect(csvRows(columns, rows, undefined)).toBe('"say ""hi"", then\nleave",1\r\n');
  });

  it("keep text that looks like a formula from running in a spreadsheet", () => {
    const rows = [{ "orders.channel": "=HYPERLINK(1)", "orders.net_revenue": -5 }];
    expect(csvRows(columns, rows, undefined)).toBe("'=HYPERLINK(1),-5\r\n");
  });

  it("mark each row current or comparison when there is a comparison", () => {
    const row = { "orders.channel": "online", "orders.net_revenue": 2 };
    expect(
      csvHeader(columns, true) +
        csvRows(columns, [row], "current") +
        csvRows(columns, [row], "comparison"),
    ).toBe(
      "period,Orders Channel,Orders Net Revenue\r\ncurrent,online,2\r\ncomparison,online,2\r\n",
    );
  });
});
