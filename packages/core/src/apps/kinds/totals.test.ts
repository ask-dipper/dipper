import { describe, expect, it, vi } from "bun:test";
import {
  cubeTotalsProblems,
  derivedTotalsProblems,
  needsCubeTotals,
  totalCells,
  totalHint,
  totalParts,
  totalledFields,
  totalsLabel,
  totalText,
} from "@dipper/contracts";

const channel = { name: "sales.channel", title: "Channel", type: "string" as const };
const revenue = {
  name: "sales.net_revenue",
  title: "Net revenue",
  type: "number" as const,
  format: "currency",
};
const aov = { name: "sales.aov", title: "AOV", type: "number" as const, format: "currency" };
const columns = [channel, revenue, aov];

const rows = [
  { "sales.channel": "Online", "sales.net_revenue": 300, "sales.aov": 30 },
  { "sales.channel": "Retail", "sales.net_revenue": 100, "sales.aov": 50 },
  { "sales.channel": "Other", "sales.net_revenue": null, "sales.aov": null },
];
const fromCube = { "sales.net_revenue": 400, "sales.aov": 33.33 };

const grouped = {
  grouping: ["sales.channel"],
  measures: ["sales.net_revenue", "sales.aov"],
  filtered: [],
};
const table = { id: "t", dataset: "d" };

describe("a table's totals row", () => {
  it("takes each measure's total from Cube, and leaves the grouping's cell empty", () => {
    const data = { rows, truncated: false, totals: fromCube };
    expect(totalCells(true, columns, data)).toEqual([
      undefined,
      { value: 400, how: "metric" },
      { value: 33.33, how: "metric" },
    ]);
  });

  it("works a named column out from the rows, skipping empty cells", () => {
    const totals = { "sales.net_revenue": "average", "sales.aov": "max" } as const;
    expect(totalCells(totals, columns, { rows, truncated: false, totals: fromCube })).toEqual([
      undefined,
      { value: 200, how: "average" },
      { value: 50, how: "max" },
    ]);
  });

  it("keeps Cube's total for a measure the totals don't name, and none leaves a cell empty", () => {
    const totals = { "sales.net_revenue": "none" } as const;
    expect(totalCells(totals, columns, { rows, truncated: false, totals: fromCube })).toEqual([
      undefined,
      undefined,
      { value: 33.33, how: "metric" },
    ]);
  });

  it("has no arithmetic over rows cut at the row limit, and none for text", () => {
    const totals = { "sales.net_revenue": "sum", "sales.channel": "sum" } as const;
    expect(totalCells(totals, [channel, revenue], { rows, truncated: true })).toEqual([
      undefined,
      { value: null, how: "sum" },
    ]);
  });

  it("doesn't read the rows for an arithmetic total that would be incomplete", () => {
    const value = vi.fn(() => 15);
    const partial = {
      get [revenue.name]() {
        return value();
      },
    };
    const totals = { [revenue.name]: "sum" } as const;
    expect(totalCells(totals, [revenue], { rows: [partial], truncated: true })).toEqual([
      { value: null, how: "sum" },
    ]);
    expect(value).not.toHaveBeenCalled();
  });

  it.each([
    ["sum", -9],
    ["average", -3],
    ["min", -8],
    ["max", 0],
  ] as const)("computes %s over numbers only, returning null when there are none", (how, value) => {
    const totals = { [revenue.name]: how };
    const mixed = [null, -1, -8, 0, "2"].map((n) => ({ [revenue.name]: n }));
    expect(totalCells(totals, [revenue], { rows: mixed, truncated: false })).toEqual([
      { value, how },
    ]);
    expect(totalCells(totals, [revenue], { rows: mixed.slice(0, 1), truncated: false })).toEqual([
      { value: null, how },
    ]);
  });

  it("writes a total in the column's format, and says when it is not a sum", () => {
    const formats = { format: { decimals: 0 } };
    expect(totalText({ value: 400, how: "metric" }, revenue, formats)).toBe("$400");
    expect(totalText({ value: 400, how: "sum" }, revenue, {})).toBe("$400");
    expect(totalText({ value: 200, how: "average" }, revenue, formats)).toBe("avg $200");
    expect(totalText({ value: null, how: "average" }, revenue, formats)).toBe("–");
    expect(totalParts({ value: 200, how: "average" }, revenue, formats)).toEqual({
      note: "avg",
      text: "$200",
    });
    expect(totalParts({ value: 400, how: "sum" }, revenue, formats).note).toBe("");
    expect(totalHint({ value: 400, how: "metric" }, "Net revenue")).toBe(
      "Net revenue over all rows",
    );
    expect(totalHint({ value: 200, how: "average" }, "Net revenue")).toBe(
      "Average of the rows' Net revenue",
    );
  });

  it("says its totals cover all rows when the table has only some of them", () => {
    const cells = [undefined, { value: 400, how: "metric" as const }];
    expect(totalsLabel(cells, false)).toBe("Total");
    expect(totalsLabel(cells, true)).toBe("Total, all rows");
    expect(totalsLabel([undefined, { value: 4, how: "sum" }], true)).toBe("Total");
  });
});

describe("what is wrong with a table's totals", () => {
  it("names the columns it totals, and none for true", () => {
    expect(totalledFields({ "sales.aov": "sum" })).toEqual(["sales.aov"]);
    expect(totalledFields(true)).toEqual([]);
    expect(totalledFields(undefined)).toEqual([]);
  });

  it("needs Cube's totals for the measures it shows and doesn't name", () => {
    expect(needsCubeTotals({ ...table, totals: true }, grouped)).toBe(true);
    expect(needsCubeTotals(table, grouped)).toBe(false);
    expect(needsCubeTotals({ ...table, totals: { "sales.aov": "sum" } }, grouped)).toBe(true);
    const all = { "sales.aov": "sum", "sales.net_revenue": "sum" } as const;
    expect(needsCubeTotals({ ...table, totals: all }, grouped)).toBe(false);
    expect(needsCubeTotals({ ...table, columns: ["sales.channel"], totals: true }, grouped)).toBe(
      false,
    );
  });

  it("refuses totals: true with no measure to total", () => {
    expect(cubeTotalsProblems({ ...table, totals: true }, { ...grouped, measures: [] })).toEqual([
      "t sets totals: true, but shows no measure of dataset d to total. Name columns instead, such as totals: { some_column: sum }.",
    ]);
  });

  it("refuses Cube's totals for a dataset that filters on its own measure", () => {
    const filtered = { ...grouped, filtered: ["sales.aov"] };
    expect(cubeTotalsProblems({ ...table, totals: true }, filtered)).toEqual([
      "t can't take its totals from Cube, since dataset d filters on its measure sales.aov: without the grouping the filter would test the total, not each row. Name each column to total instead, such as totals: { sales.aov: sum }.",
    ]);
    expect(needsCubeTotals({ ...table, totals: true }, filtered)).toBe(false);
    const all = { "sales.aov": "sum", "sales.net_revenue": "sum" } as const;
    expect(cubeTotalsProblems({ ...table, totals: all }, filtered)).toEqual([]);
  });

  it("refuses totals: true over a derived dataset", () => {
    expect(derivedTotalsProblems({ ...table, totals: true })).toEqual([
      "t sets totals: true, but dataset d is derived, so Cube has no totals for it. Name each column to total, such as totals: { share: sum }.",
    ]);
    expect(derivedTotalsProblems({ ...table, totals: { share: "sum" } })).toEqual([]);
  });
});
