import { describe, expect, it } from "bun:test";
import { namedIn, spansIn, type Named } from "./match-names.ts";

describe("namedIn", () => {
  it("matches an accented letter however the text stores it", () => {
    // The title holds é as one character, and the text as e followed by a separate accent.
    const entries: Named[] = [
      { name: "sales.cafe_sales", kind: "measure", title: "Caf\u00e9 sales" },
    ];
    expect(namedIn("Cafe\u0301 sales last week", entries)).toEqual({
      exact: new Set(["sales.cafe_sales"]),
      ambiguous: [],
    });
  });
});

describe("namedIn with plurals", () => {
  it("names an entry by the plural or the singular of its title or alias", () => {
    const entries: Named[] = [
      {
        name: "wholesale_account",
        kind: "term",
        title: "Wholesale account",
        aliases: ["stockist"],
      },
      { name: "orders.count", kind: "measure", title: "Orders" },
      { name: "products.category", kind: "dimension", title: "Categories" },
    ];
    expect(namedIn("Stockists by order category", entries)).toEqual({
      exact: new Set(["wholesale_account", "orders.count", "products.category"]),
      ambiguous: [],
    });
  });

  it("quotes the words as the text has them when they name more than one", () => {
    const entries: Named[] = [
      { name: "orders.retailer", kind: "dimension", title: "Retailer" },
      {
        name: "wholesale_account",
        kind: "term",
        title: "Wholesale account",
        aliases: ["retailers"],
      },
    ];
    expect(namedIn("sales by retailers", entries)).toEqual({
      exact: new Set(["orders.retailer", "wholesale_account"]),
      ambiguous: [{ words: "retailers", names: ["orders.retailer", "wholesale_account"] }],
    });
  });
});

describe("spansIn", () => {
  const entries: Named[] = [
    { name: "sales.net_revenue", kind: "measure", title: "Net revenue", aliases: ["revenue"] },
    { name: "sales.gross_revenue", kind: "measure", title: "Gross revenue", aliases: ["revenue"] },
    { name: "orders.count", kind: "measure", title: "Orders" },
    { name: "orders.channel", kind: "dimension", title: "Channel" },
    { name: "visits.channel", kind: "dimension", title: "Channel" },
  ];

  it("says where each name is, as the text has it, with what it may mean", () => {
    const text = "Revenue and Net  revenue per order, by channels?";
    expect(spansIn(text, entries)).toEqual([
      { from: 0, to: 7, words: "Revenue", names: ["sales.gross_revenue", "sales.net_revenue"] },
      { from: 12, to: 24, words: "Net  revenue", names: ["sales.net_revenue"] },
      { from: 29, to: 34, words: "order", names: ["orders.count"] },
      // A dimension two cubes have means one thing.
      { from: 39, to: 47, words: "channels", names: ["orders.channel"] },
    ]);
  });

  it("leaves out words that overlap a name before them", () => {
    const both: Named[] = [
      { name: "a.net_revenue", kind: "measure", title: "Net revenue" },
      { name: "a.revenue_growth", kind: "measure", title: "Revenue growth" },
    ];
    expect(spansIn("net revenue growth", both).map(({ words }) => words)).toEqual(["net revenue"]);
  });
});
