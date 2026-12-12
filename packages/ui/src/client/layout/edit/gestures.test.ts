import type { Block } from "@dipper/core/browser";
import { describe, expect, it } from "bun:test";
import { gripped, pressed, previewed, stepped, type Gesture } from "./gestures.ts";
import type { Metrics } from "./metrics.ts";

// A grid 1184 pixels wide at the window's corner: columns 100 pixels apart, rows 20.
const METRICS: Metrics = { corner: { x: 0, y: 0 }, pitch: 100 };

const block = (id: string, ...[x, y, w, h]: [number, number, number, number]): Block => ({
  id,
  x,
  y,
  w,
  h,
});

// A tall chart on the left with a small KPI beside it, and a table under both.
const tall = block("tall", 0, 0, 4, 20);
const small = block("small", 4, 0, 4, 8);
const table = block("table", 0, 20, 12, 12);
const PAGE = [tall, small, table];

/** The small KPI pressed 10 pixels into its title bar. */
const press = (): Gesture => pressed(small, { x: 410, y: 10 }, { x: 400, y: 0 });

const to = (gesture: Gesture, x: number, y: number): Gesture =>
  stepped(gesture, PAGE, METRICS, { x, y });

describe("a move", () => {
  it("stays a press until the pointer has travelled more than 5 pixels", () => {
    const near = to(press(), 413, 14);
    expect(near.moving).toBe(false);
    expect(near.target).toEqual(small);
    expect(to(near, 420, 10).moving).toBe(true);
  });

  it("aims at the column and row nearest the component's corner, and stays on the grid", () => {
    // The corner is 10 pixels up and left of the pointer.
    expect(to(press(), 849, 10).target).toMatchObject({ x: 8, y: 0 });
    expect(to(press(), 2000, 10).target).toMatchObject({ x: 8, y: 0 });
    expect(to(press(), -500, -500).target).toMatchObject({ x: 0, y: 0 });
  });

  it("swaps with a tall neighbour once, at the neighbour's middle", () => {
    const above = to(press(), 10, 190);
    expect(above.target).toMatchObject({ x: 0, y: 0 });
    const below = to(above, 10, 230);
    expect(below.target).toMatchObject({ x: 0, y: 20 });
  });

  it("aims at where the drop comes to rest, not at the row under the pointer", () => {
    expect(to(press(), 410, 900).target).toMatchObject({ x: 4, y: 32 });
  });

  it("asks for the cell under it, and draws what that leaves", () => {
    // Dropped low on the table, it asks for a row inside it and comes to rest under the tall chart.
    const low = to(press(), 10, 500);
    expect(low.aim).toMatchObject({ x: 0, y: 25 });
    expect(low.target).toMatchObject({ x: 0, y: 20 });
    expect(previewed(PAGE, low).map(({ id, y }) => [id, y])).toEqual([
      ["tall", 0],
      ["small", 20],
      ["table", 28],
    ]);
  });

  it("draws the others around its target", () => {
    const over = to(press(), 10, 10);
    expect(previewed(PAGE, over)).toEqual([
      block("small", 0, 0, 4, 8),
      block("tall", 0, 8, 4, 20),
      block("table", 0, 28, 12, 12),
    ]);
  });
});

describe("a resize", () => {
  const min = { w: 2, h: 8 };
  /** The small KPI held by a handle, 4 pixels past its card's bottom right corner. */
  const grip = (edges: "right" | "bottom" | "corner"): Gesture =>
    gripped(small, edges, min, { pointer: { x: 788, y: 148 }, corner: { x: 784, y: 144 } });

  it("shows once the pointer moves, so a double-click stays one", () => {
    expect(grip("corner").moving).toBe(false);
    expect(grip("corner").target).toEqual(small);
    expect(to(grip("corner"), 789, 148).moving).toBe(true);
  });

  it("snaps the width to columns and the height to two rows at a time", () => {
    expect(to(grip("corner"), 1040, 215).target).toMatchObject({ x: 4, y: 0, w: 7, h: 12 });
    expect(to(grip("corner"), 1040, 190).target).toMatchObject({ w: 7, h: 10 });
  });

  it("changes only what its handle drags", () => {
    expect(to(grip("right"), 1040, 400).target).toMatchObject({ w: 7, h: 8 });
    expect(to(grip("bottom"), 1040, 400).target).toMatchObject({ w: 4, h: 20 });
  });

  it("stops at the smallest the component can be, and at the grid's right edge", () => {
    expect(to(grip("corner"), 0, 0).target).toMatchObject({ w: 2, h: 8 });
    expect(to(grip("corner"), 5000, 148).target).toMatchObject({ w: 8 });
    expect(to(grip("bottom"), 788, 99_999).target).toMatchObject({ h: 160 });
  });
});
