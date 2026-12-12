import { expect, it } from "bun:test";
import { scrollSpeed } from "./scroll.ts";

it("scrolls only near the window's top and bottom edges, faster the nearer the pointer is", () => {
  expect(scrollSpeed(400, 800)).toBe(0);
  expect(scrollSpeed(56, 800)).toBe(0);
  expect(scrollSpeed(26, 800)).toBe(-10);
  expect(scrollSpeed(-4, 800)).toBe(-20);
  expect(scrollSpeed(744, 800)).toBe(0);
  expect(scrollSpeed(774, 800)).toBe(10);
});
