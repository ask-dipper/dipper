import * as display from "@dipper/core/browser";
import { describe, expect, it, vi } from "bun:test";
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

  it("sizes increasing counts without formatting the whole column", () => {
    const rows = Array.from({ length: 10_000 }, (_, index) => ({ revenue: index }));
    const formats = { format: { style: "number" } } as const;
    const writes = vi.fn(display.numberFormatter("number"));
    vi.spyOn(display, "numberFormatter").mockReturnValueOnce(writes);
    expect(widestTexts([revenue], { rows, formats })).toEqual([["1,000"]]);
    expect(writes.mock.calls.length).toBeLessThan(20);
  });

  it("keeps the first longest label across rounding, sign, cents, and compact units", () => {
    const values = [
      [0, -0, 9, 9.999, 8.99, -0.987, 4.995],
      [990, 100, 99.995, 99.994, -100, -99.9, -1234],
      [12, 11.1, 10.11, 12.99, 8.1, 0.1559],
      [0.998, 0.9, 0.889, 0.9995, 0.9994, -0.1, -0.115],
      [1e6, 99_999, 999.9, 999.999, -99.99, -0.005],
      [1e15, 1e16, 1e20, -1e20, 1e28, -1e28],
    ];
    for (const style of ["number", "currency", "percent"] as const) {
      for (const format of [{ style }, { style, decimals: 3 }, { style, compact: true }]) {
        for (const numbers of values) {
          const rows = numbers.map((value) => ({ revenue: value }));
          const labels = numbers.map((value) =>
            display.formatNumber(value, revenue.format, format),
          );
          const longest = labels.reduce((a, b) => (a.length >= b.length ? a : b));
          expect(widestTexts([revenue], { rows, formats: { format } })).toEqual([[longest]]);
        }
      }
    }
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
