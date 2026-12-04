import { expect, it } from "vitest";
import { runnableMemberOf } from "./model.ts";

it("prefers a public measure to a dimension and skips private measures", () => {
  expect(
    runnableMemberOf({
      name: "orders",
      measures: [{ name: "cost", public: false }, { name: "count" }],
      dimensions: [{ name: "region" }],
    }),
  ).toEqual({ measures: ["orders.count"], limit: 1 });
});

it("has no check when the cube has only a hidden measure, a public key, and a segment", () => {
  expect(
    runnableMemberOf({
      name: "lookup",
      measures: [{ name: "count", public: false }],
      dimensions: [{ name: "id", primary_key: true, public: true }],
      segments: [{ name: "active" }],
    }),
  ).toBeUndefined();
});
