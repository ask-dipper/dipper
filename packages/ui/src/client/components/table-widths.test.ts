import type { Column } from "@dipper/core/browser";
import { describe, expect, it } from "bun:test";
import { clampWidth, mayWrap, widthsOf, withCellPart, wrapsOf } from "./table-widths.ts";

const body: Column = { name: "reviews.body", title: "Body", type: "string" };
const stars: Column = { name: "reviews.stars", title: "Stars", type: "number" };

describe("a column's own width", () => {
  const cells = { "reviews.body": { width: 360 } };

  it("is what cells sets, or none", () => {
    expect(widthsOf([body, stars], cells, { cells, widths: {} })).toEqual([360, undefined]);
  });

  it("gives way to a hand resize, and null sizes the column itself again", () => {
    const resized = { cells, widths: { "reviews.body": null, "reviews.stars": 120 } };
    expect(widthsOf([body, stars], cells, resized)).toEqual([undefined, 120]);
  });

  it("drops hand resizes made against other cells, as after a saved change or an undo", () => {
    const resized = { cells: undefined, widths: { "reviews.body": 200 } };
    expect(widthsOf([body], cells, resized)).toEqual([360]);
  });

  it("stays between 48 and 960 whole pixels", () => {
    expect([clampWidth(10), clampWidth(100.4), clampWidth(5000)]).toEqual([48, 100, 960]);
  });
});

describe("whether a column wraps", () => {
  it("is on for text unless it says not to, and never for numbers or pictures", () => {
    const cells = { "products.image_url": { show: "image" } } as const;
    const image: Column = { name: "products.image_url", title: "Image", type: "string" };
    expect([body, stars, image].map((column) => wrapsOf(cells, column))).toEqual([
      true,
      false,
      false,
    ]);
    expect(wrapsOf({ "reviews.body": { wrap: false } }, body)).toBe(false);
  });

  it("measures rows only when a value is long enough to wrap, or the column is narrowed", () => {
    const sizes = { widths: [undefined, undefined], widest: [["Lovely color."], ["5"]] };
    expect(mayWrap([body, stars], undefined, sizes)).toBe(false);
    const long = { ...sizes, widest: [["Soft, warm, and big enough for two."], ["5"]] };
    expect(mayWrap([body, stars], undefined, long)).toBe(true);
    expect(mayWrap([body, stars], { "reviews.body": { wrap: false } }, long)).toBe(false);
    expect(mayWrap([body, stars], undefined, { ...sizes, widths: [96, undefined] })).toBe(true);
  });
});

describe("the cells a change leaves", () => {
  it("sets one part of a column's display and keeps the rest", () => {
    const cells = { "reviews.body": { wrap: true }, "sales.total": { show: "bar" } } as const;
    expect(withCellPart(cells, "reviews.body", "width", 300)).toEqual({
      "reviews.body": { wrap: true, width: 300 },
      "sales.total": { show: "bar" },
    });
  });

  it("removes a display left empty, and cells when nothing is left", () => {
    const cells = { "reviews.body": { width: 300 } };
    expect(withCellPart(cells, "reviews.body", "width", undefined)).toBeNull();
    expect(withCellPart(undefined, "reviews.body", "wrap", true)).toEqual({
      "reviews.body": { wrap: true },
    });
  });
});
