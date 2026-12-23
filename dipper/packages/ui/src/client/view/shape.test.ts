import { describe, expect, it } from "bun:test";
import { shapeOf, unitSplit } from "./shape.ts";

describe("shapeOf and unitSplit", () => {
  it("puts percent on the right axis when paired with currency", () => {
    const columns = [
      { name: "sales.happened_at.month", title: "Month", type: "time" as const },
      {
        name: "sales.discount_rate",
        title: "Discount rate",
        type: "number" as const,
        format: "percent" as const,
      },
      {
        name: "sales.discounts",
        title: "Discounts",
        type: "number" as const,
        format: "currency" as const,
      },
    ];
    expect(unitSplit(columns)).toEqual({
      kind: "dual",
      left: ["sales.discounts"],
      right: ["sales.discount_rate"],
    });
    expect(shapeOf({ columns, rows: [{}], truncated: false })).toBe("line");
  });

  it("picks combo for mixed two-unit categories and table for three or more unit styles", () => {
    const twoUnits = [
      { name: "sales.sales_channel", title: "Channel", type: "string" as const },
      {
        name: "sales.discounts",
        title: "Discounts",
        type: "number" as const,
        format: "currency" as const,
      },
      {
        name: "sales.discount_rate",
        title: "Discount rate",
        type: "number" as const,
        format: "percent" as const,
      },
    ];
    expect(shapeOf({ columns: twoUnits, rows: [{}], truncated: false })).toBe("combo");

    const threeUnits = [
      ...twoUnits,
      { name: "sales.units", title: "Units", type: "number" as const },
    ];
    expect(unitSplit(threeUnits)).toEqual({ kind: "many" });
    expect(shapeOf({ columns: threeUnits, rows: [{}], truncated: false })).toBe("table");
  });
});
