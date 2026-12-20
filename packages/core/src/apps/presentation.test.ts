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

  it("warns when a line or bar chart mixes unit styles on one axis", () => {
    const [line] = checkPresentation(
      [{ id: "c1", type: "line", state: "drawn" }],
      new Map([
        [
          "c1",
          {
            component: {
              id: "c1",
              type: "line",
              dataset: "d1",
              x: "sales.happened_at.month",
              y: ["sales.discounts", "sales.discount_rate"],
            },
            columns,
          },
        ],
      ]),
    );
    expect(line?.warnings).toEqual([
      expect.stringContaining("Mixes currency and percent units on the left axis"),
    ]);

    const [bar] = checkPresentation(
      [{ id: "c2", type: "bar", state: "drawn" }],
      new Map([
        [
          "c2",
          {
            component: {
              id: "c2",
              type: "bar",
              dataset: "d1",
              x: "sales.happened_at.month",
              y: ["sales.discounts", "sales.discount_rate"],
            },
            columns,
          },
        ],
      ]),
    );
    expect(bar?.warnings).toEqual([
      expect.stringContaining("Use a combo chart or split into separate charts"),
    ]);
  });

  it("does not warn when mixed units are split across left and right axes", () => {
    const [line] = checkPresentation(
      [{ id: "c3", type: "line", state: "drawn" }],
      new Map([
        [
          "c3",
          {
            component: {
              id: "c3",
              type: "line",
              dataset: "d1",
              x: "sales.happened_at.month",
              y: ["sales.discounts", "sales.discount_rate"],
              right: ["sales.discount_rate"],
            },
            columns,
          },
        ],
      ]),
    );
    expect(line?.warnings).toBeUndefined();
  });
});
