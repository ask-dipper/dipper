import { describe, expect, it } from "bun:test";
import type { SlideElement } from "@dipper/core/browser";
import { snapMoveBox, snapResizeBox } from "./snap-guides.ts";

const SIBLINGS: readonly SlideElement[] = [
  {
    id: "card_a",
    kind: "shape",
    shape: "rounded",
    at: { x: 200, y: 300, w: 400, h: 200, z: 1 },
  },
];

describe("slide snap guides", () => {
  it("snaps a moving element's left edge and vertical center to another element", () => {
    const result = snapMoveBox({ x: 206, y: 355, w: 240, h: 100 }, SIBLINGS);
    expect(result.x).toBe(200);
    expect(result.y).toBe(350);
    expect(result.guides).toHaveLength(2);
    expect(result.guides[0]?.axis).toBe("x");
    expect(result.guides[0]?.source).toBe("element");
    expect(result.guides[0]?.pos).toBe(200);
    expect(result.guides[1]?.axis).toBe("y");
    expect(result.guides[1]?.source).toBe("element");
    expect(result.guides[1]?.pos).toBe(400);
  });

  it("distinguishes page margin guides from element guides", () => {
    const result = snapMoveBox({ x: 92, y: 600, w: 240, h: 80 }, SIBLINGS);
    expect(result.x).toBe(88);
    expect(result.guides[0]?.source).toBe("page");
  });

  it("snaps a moving element's right edge to another element's right edge", () => {
    const result = snapMoveBox({ x: 354, y: 600, w: 240, h: 80 }, SIBLINGS);
    expect(result.x).toBe(360);
    expect(result.guides.some((g) => g.axis === "x" && g.pos === 600)).toBe(true);
  });

  it("snaps a resizing east edge to another element's right edge", () => {
    const result = snapResizeBox({ x: 200, y: 540, w: 394, h: 100 }, "e", SIBLINGS);
    expect(result.box.w).toBe(400);
    expect(result.guides.some((g) => g.axis === "x" && g.pos === 600)).toBe(true);
  });
});
