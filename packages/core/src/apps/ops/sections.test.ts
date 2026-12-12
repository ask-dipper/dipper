import { expect, it } from "bun:test";
import { standardSections } from "./sections.ts";
it("keeps a neighboring stack in place beside a short-width legacy heading", () => {
  const adjacent = [
    { id: "value", x: 6, y: 0, w: 6, h: 8 },
    { id: "note", x: 6, y: 8, w: 6, h: 4 },
  ];
  const grid = standardSections(
    [{ id: "heading", x: 0, y: 0, w: 6, h: 12 }, ...adjacent],
    new Set(["heading"]),
  );
  expect(grid).toEqual([{ id: "heading", x: 0, y: 0, w: 6, h: 3 }, ...adjacent]);
});
