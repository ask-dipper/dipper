import { expect, it } from "bun:test";
import { rowsFor } from "./fit.ts";

it("turns a card height into rows, rounded up to a step of two, within the component's limits", () => {
  const min = { w: 3, h: 12 };
  // 264 pixels and the 16-pixel gutter are 14 rows.
  expect(rowsFor(264, min)).toBe(14);
  expect(rowsFor(270, min)).toBe(16);
  expect(rowsFor(40, min)).toBe(12);
  expect(rowsFor(9000, min)).toBe(40);
});
