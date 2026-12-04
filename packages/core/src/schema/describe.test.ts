import Type from "typebox";
import { describe, expect, it } from "vitest";
import { Component } from "../apps/kinds/index.ts";
import { describeErrors } from "./describe.ts";

const Shape = Type.Union([
  Type.Object(
    { kind: Type.Literal("circle"), radius: Type.Number() },
    { additionalProperties: false },
  ),
  Type.Object(
    { kind: Type.Union([Type.Literal("square"), Type.Literal("cube")]), side: Type.Number() },
    { additionalProperties: false },
  ),
]);

describe("describeErrors", () => {
  it("names the problem of the union member the value's tag picks", () => {
    expect(describeErrors(Shape, { kind: "square", side: "wide" })).toBe("/side must be number");
    expect(
      describeErrors(Type.Array(Shape), [{ kind: "circle", radius: 1 }, { kind: "cube" }]),
    ).toBe("/1 must have required properties side");
  });

  it("names the tags a union takes when the value's tag is none of them", () => {
    expect(describeErrors(Shape, { kind: "star", points: 5 })).toBe(
      "/kind must be one of circle, square, cube",
    );
  });

  it("leaves out a union member the value's shape rules out", () => {
    const Layout = Type.Union([Type.Array(Shape), Type.Object({ fill: Shape })]);
    expect(describeErrors(Layout, [{ kind: "circle", radius: "big" }])).toBe(
      "/0/radius must be number",
    );
    expect(describeErrors(Layout, "none")).toBe(
      "input must be array; input must be object; input must match a schema in anyOf",
    );
  });

  it("reports a line chart's bad color, not the fields a KPI would take", () => {
    const chart = {
      id: "weekly_revenue",
      type: "line",
      dataset: "revenue",
      x: "week",
      y: ["net_revenue"],
      labels: { net_revenue: "Net revenue" },
      colors: { net_revenue: "#1f77b4" },
    };
    expect(describeErrors(Component, chart)).toBe("/colors/net_revenue must be integer");
  });

  it("reports a placeholder's own problem, and no chart's fields for it", () => {
    const sketched = { id: "idea", type: "line", placeholder: { categories: [1200] } };
    expect(describeErrors(Component, sketched)).toBe("/placeholder/categories/0 must be string");
  });
});
