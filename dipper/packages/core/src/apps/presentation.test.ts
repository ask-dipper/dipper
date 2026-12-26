import { describe, expect, it } from "bun:test";
import { checkPresentation } from "./presentation.ts";

it("keeps the table's existing warnings when it spots a cut-off heading", () => {
  const component = {
    id: "sales",
    type: "table" as const,
    dataset: "orders",
    cells: { revenue: { width: 80 } },
  };
  const columns = [
    {
      name: "revenue",
      title: "Online store revenue",
      type: "number" as const,
      format: "currency" as const,
    },
  ];
  const existing = "The dataset doesn't say how it works its numbers out.";
  const [row] = checkPresentation(
    [{ id: "sales", type: "table", state: "drawn", warnings: [existing] }],
    new Map([["sales", { component, columns }]]),
  );
  expect(row?.warnings).toEqual([existing, expect.stringContaining("Online store revenue")]);
});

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

  it("leaves a numeric x out of the axis units, and out of the chart's own format", () => {
    const days = { name: "repeat.days_since_first", title: "Days", type: "number" as const };
    const rate = {
      name: "repeat.rate",
      title: "Repeat rate",
      type: "number" as const,
      format: "percent" as const,
    };
    const curve = {
      id: "c4",
      type: "line" as const,
      dataset: "d1",
      x: "repeat.days_since_first",
      y: ["repeat.rate"],
    };
    const check = (component: typeof curve & { format?: { style: "percent" } }) =>
      checkPresentation(
        [{ id: "c4", type: "line", state: "drawn" }],
        new Map([["c4", { component, columns: [days, rate] }]]),
      )[0]?.warnings;
    expect(check(curve)).toBeUndefined();
    expect(check({ ...curve, format: { style: "percent" } })).toBeUndefined();
  });
});
