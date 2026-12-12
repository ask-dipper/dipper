import { Value } from "typebox/value";
import { describe, expect, it } from "bun:test";
import { Cells, cellsFields, cellsProblems } from "@dipper/contracts";

describe("a column's width and wrapping", () => {
  it("takes a width in whole pixels from 48 to 960, and wrap", () => {
    expect(Value.Check(Cells, { "reviews.body": { width: 360, wrap: true } })).toBe(true);
    expect(Value.Check(Cells, { a: { width: 48 }, b: { width: 960 }, c: { wrap: false } })).toBe(
      true,
    );
    expect(Value.Check(Cells, { a: { width: 47 } })).toBe(false);
    expect(Value.Check(Cells, { a: { width: 961 } })).toBe(false);
    expect(Value.Check(Cells, { a: { width: 100.5 } })).toBe(false);
    expect(Value.Check(Cells, { a: { wrap: "yes" } })).toBe(false);
  });

  it("needs nothing else from the column's display", () => {
    const cells = { "reviews.body": { width: 360, wrap: true } } as const;
    expect(cellsProblems({ id: "t", cells })).toEqual([]);
  });
});

describe("what is wrong with a table's cells", () => {
  it("accepts bars and heatmaps on columns the table shows", () => {
    const cells = {
      "sales.net_revenue": { show: "bar" },
      "sales.return_rate": { heat: "diverging", center: 0.08, max: 1 },
      week_1: { heat: "sequential", scale: "retention" },
    } as const;
    expect(cellsProblems({ id: "t", cells })).toEqual([]);
    expect(cellsProblems({ id: "t" })).toEqual([]);
  });

  it("names a column the table doesn't show", () => {
    const table = {
      id: "t",
      columns: ["sales.channel"],
      cells: { "sales.aov": { show: "bar" } } as const,
    };
    expect(cellsProblems(table)).toEqual([
      "t sets cells for sales.aov, which it doesn't show. It shows: sales.channel.",
    ]);
  });

  it("refuses a center without a diverging heat, and a scale with nothing to draw", () => {
    const cells = {
      a: { heat: "sequential", center: 1 },
      b: { min: 0 },
      c: { show: "bar", min: 5, max: 5 },
    } as const;
    expect(cellsProblems({ id: "t", cells })).toEqual([
      "t's cells for a sets a center, which only heat: diverging has.",
      "t's cells for b sets a scale with nothing to draw on it: add show: bar or heat.",
      "t's cells for c sets min 5, which isn't below its max 5.",
    ]);
  });

  it("takes an href only on a link, and reads its column from the dataset", () => {
    const cells = {
      "products.image_url": { show: "image" },
      "products.title": { show: "link", href: "products.page_url" },
      "products.sku": { show: "image", href: "products.page_url" },
    } as const;
    expect(cellsProblems({ id: "t", cells })).toEqual([
      "t's cells for products.sku sets an href, which only show: link has.",
    ]);
    expect(cellsFields(cells)).toEqual(["products.page_url", "products.page_url"]);
  });
});
