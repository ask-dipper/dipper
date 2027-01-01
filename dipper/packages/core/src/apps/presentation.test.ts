import { describe, expect, it } from "bun:test";
import { checkPresentation } from "./presentation.ts";

describe("checkPresentation mixed units", () => {
  const columns = [
    { name: "sales.happened_at.month", title: "Month", type: "time" as const },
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

  /** What the check warns of for discounts in dollars and their rate on one chart. */
  const warningsFor = (type: "line" | "bar", right?: string[]) => {
    const component = {
      id: "c1",
      type,
      dataset: "d1",
      x: "sales.happened_at.month",
      y: ["sales.discounts", "sales.discount_rate"],
      ...(right && { right }),
    };
    return checkPresentation(
      [{ id: "c1", type, state: "drawn" }],
      new Map([["c1", { component, columns }]]),
    )[0]?.warnings;
  };

  it("warns when a line or bar chart mixes unit styles on one axis", () => {
    expect(warningsFor("line")).toEqual([
      expect.stringContaining("Mixes currency and percent units on the left axis"),
    ]);
    expect(warningsFor("bar")).toEqual([
      expect.stringContaining("Use a combo chart or split into separate charts"),
    ]);
  });

  it("does not warn when mixed units are split across left and right axes", () => {
    expect(warningsFor("line", ["sales.discount_rate"])).toBeUndefined();
  });
});
