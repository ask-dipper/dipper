import { describe, expect, it } from "bun:test";
import { placedBy } from "./placing.ts";

const a = { id: "a", x: 0, y: 0, w: 4, h: 8 };
const b = { id: "b", x: 4, y: 0, w: 4, h: 8 };

describe("placedBy", () => {
  it("moves a block onto another, which goes below it", () => {
    expect(placedBy([a, b], { op: "layout.move", id: "a", x: 4, y: 0 })).toEqual([
      { ...a, x: 4 },
      { ...b, y: 8 },
    ]);
  });

  it("keeps the size a resize leaves out", () => {
    expect(placedBy([a, b], { op: "layout.resize", id: "a", h: 12 })).toEqual([{ ...a, h: 12 }, b]);
  });

  it("leaves nothing to place for a component that isn't there", () => {
    expect(placedBy([a], { op: "layout.move", id: "c", x: 0, y: 0 })).toBeUndefined();
  });
});
