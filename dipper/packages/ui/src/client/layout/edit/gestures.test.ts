import { landing } from "@dipper/core/browser";
import { expect, it } from "bun:test";
import { gestureOp, gripped, stepped } from "./gestures.ts";
import { heightOf, widthOf } from "./metrics.ts";

const start = { id: "note", x: 0, y: 0, w: 4, h: 8 };

it("sends both changed dimensions when dragging a corner", () => {
  const grid = { corner: { x: 0, y: 0 }, pitch: 100 };
  const corner = { x: widthOf(grid, start.w), y: heightOf(start.h) };
  const held = gripped(start, "corner", { w: 2, h: 4 }, { pointer: corner, corner });
  const drag = stepped(held, [start], grid, { x: corner.x + grid.pitch, y: corner.y + 40 });
  expect(gestureOp(drag)).toEqual({ op: "layout.resize", id: "note", w: 5, h: 10 });
});

it("skips a move that floats back into place", () => {
  const aim = { ...start, y: 6 };
  const target = landing([start], aim);
  expect(gestureOp({ kind: "move", start, aim, target })).toBeUndefined();
});

it("asks for the chosen row even when the card will float to a higher one", () => {
  const aim = { ...start, x: 1, y: 6 };
  const target = landing([start], aim);
  expect(target.y).toBe(0);
  expect(gestureOp({ kind: "move", start, aim, target })).toEqual({
    op: "layout.move",
    id: "note",
    x: 1,
    y: 6,
  });
});
