import { describe, expect, it } from "vitest";
import { widestTexts } from "./table-widest.ts";

const store = { name: "store", title: "Store", type: "string" as const };
const revenue = { name: "revenue", title: "Revenue", type: "number" as const, format: "currency" };
const day = { name: "day", title: "Day", type: "time" as const };
const image = { name: "image", title: "Image", type: "string" as const };

describe("widestTexts", () => {
  it("finds each column's widest values among every row, far past the ones in view", () => {
    const rows = Array.from({ length: 5_000 }, (_, index) => ({
      store: index === 4_321 ? "The longest store name of them all" : `Store ${String(index)}`,
      revenue: index === 3_210 ? 1_234_567.891 : index,
    }));
    const [stores, revenues] = widestTexts([store, revenue], { rows, formats: {} });
    expect(stores).toEqual(["The longest store name of them all", "Store 1000", "Store 1001"]);
    expect(revenues).toEqual(["$1,234,568"]);
  });

  it("writes numbers in the format the table sets", () => {
    const rows = [{ revenue: 999.6 }, { revenue: 12_345_000 }];
    const formats = { format: { decimals: 0 }, formats: { revenue: { compact: true } } };
    expect(widestTexts([revenue], { rows, formats })).toEqual([["$12M"]]);
    expect(widestTexts([revenue], { rows, formats: {} })).toEqual([["$12,345,000"]]);
  });

  it("takes the longest label among the dates, whichever rows hold it", () => {
    const rows = [
      { day: "2026-05-05T00:00:00.000" },
      { day: "2026-09-30T00:00:00.000" },
      { day: "2026-05-06T00:00:00.000" },
    ];
    expect(widestTexts([day], { rows, formats: {} })).toEqual([["Sep 28, 2026"]]);
  });

  it("skips empty cells, and a column of pictures, whose size never depends on the value", () => {
    const rows = [{ store: null, image: "https://cdn.example.com/a-very-long-address.jpg" }];
    const cells = { image: { show: "image" } } as const;
    expect(widestTexts([store, image], { rows, formats: {}, cells })).toEqual([[], []]);
  });

  it("copies no more of a huge value than a cell could show", () => {
    const rows = [{ store: "x".repeat(5_000) }];
    expect(widestTexts([store], { rows, formats: {} })[0]?.[0]).toHaveLength(200);
  });
});
