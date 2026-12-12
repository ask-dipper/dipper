import { describe, expect, it } from "bun:test";
import {
  dropRow,
  floatUp,
  freeSpot,
  landing,
  place,
  placementProblems,
  pushDown,
  snapHeight,
  stepHeight,
  type Block,
} from "@dipper/contracts";

const block = (id: string, ...[x, y, w, h]: [number, number, number, number]): Block => ({
  id,
  x,
  y,
  w,
  h,
});
const rows = (blocks: readonly Block[]): [string, number][] => blocks.map(({ id, y }) => [id, y]);
const named = (blocks: readonly Block[], id: string): Block => {
  const found = blocks.find((held) => held.id === id);
  if (found === undefined) {
    throw new Error(`No block ${id}`);
  }
  return found;
};

// A full-width trend, a full-width table under it, and a half-width pie under that.
const trend = block("trend", 0, 0, 12, 16);
const table = block("table", 0, 16, 12, 20);
const pie = block("pie", 0, 36, 6, 12);
const page = [trend, table, pie];

describe("floating up", () => {
  it("raises each block until it meets one above it, and keeps the space beside it", () => {
    const floated = floatUp([
      block("trend", 0, 0, 6, 16),
      block("table", 2, 40, 8, 20),
      block("pie", 9, 30, 3, 12),
    ]);
    expect(named(floated, "table")).toEqual(block("table", 2, 16, 8, 20));
    expect(named(floated, "pie")).toEqual(block("pie", 9, 0, 3, 12));
    expect(floated.map(({ id }) => id)).toEqual(["trend", "pie", "table"]);
  });

  it("leaves a layout with no space above its blocks as it is", () => {
    expect(floatUp(page)).toEqual(page);
  });
});

describe("pushing down", () => {
  it("moves what the block lands on below it, and what that lands on below that", () => {
    expect(rows(pushDown(page, { ...pie, y: 0 }))).toEqual([
      ["pie", 0],
      ["trend", 12],
      ["table", 28],
    ]);
  });

  it("leaves a block beside the moved one where it is", () => {
    const pushed = pushDown(
      [block("a", 0, 0, 6, 8), block("b", 6, 0, 6, 8)],
      block("c", 0, 0, 6, 4),
    );
    expect(named(pushed, "b").y).toBe(0);
    expect(named(pushed, "a").y).toBe(4);
  });
});

describe("placing a block", () => {
  it("pushes the others down and floats everything up, the placed block included", () => {
    expect(rows(place(page, { ...pie, y: 0 }))).toEqual([
      ["pie", 0],
      ["trend", 12],
      ["table", 28],
    ]);
    // Placed far below everything, it rises to the last block's bottom.
    expect(named(place(page, { ...pie, y: 90 }), "pie").y).toBe(36);
  });

  it("lets the blocks below a block that got shorter rise", () => {
    expect(named(place(page, { ...trend, h: 12 }), "table").y).toBe(12);
  });
});

describe("the row a drop aims at", () => {
  it("lands under a block once the drop is past its middle, and on top of it before", () => {
    expect(dropRow(page, trend, 0, 26)).toBe(36);
    expect(dropRow(page, trend, 0, 20)).toBe(20);
  });

  it("swaps a block with a tall neighbour once, at the neighbour's middle", () => {
    const tall = block("tall", 0, 0, 4, 20);
    const small = block("small", 4, 0, 4, 8);
    const blocks = [tall, small];
    const outcomes = new Map<number, number[]>();
    for (let pointer = 0; pointer < 30; pointer += 1) {
      const y = dropRow(blocks, small, 0, pointer);
      const rest = landing(blocks, { ...small, x: 0, y }).y;
      outcomes.set(rest, [...(outcomes.get(rest) ?? []), pointer]);
    }
    expect([...outcomes.keys()]).toEqual([0, 20]);
    expect(outcomes.get(0)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it("swaps back the other way from below", () => {
    const below = place([block("tall", 0, 0, 4, 20)], block("small", 0, 20, 4, 8));
    const small = named(below, "small");
    expect(landing(below, { ...small, y: dropRow(below, small, 0, 11) }).y).toBe(20);
    expect(landing(below, { ...small, y: dropRow(below, small, 0, 9) }).y).toBe(0);
  });
});

describe("the first free spot", () => {
  it("fills the room beside the last block before starting below it", () => {
    const kpis = [block("a", 0, 0, 4, 8), block("b", 4, 0, 4, 8)];
    expect(freeSpot(kpis, { w: 4, h: 8 })).toEqual({ x: 8, y: 0 });
    expect(freeSpot(kpis, { w: 12, h: 22 })).toEqual({ x: 0, y: 8 });
  });

  it("keeps to a column that was asked for", () => {
    const blocks = [block("a", 0, 0, 4, 8)];
    expect(freeSpot(blocks, { w: 4, h: 8 }, 0)).toEqual({ x: 0, y: 8 });
    expect(freeSpot(blocks, { w: 4, h: 8 }, 6)).toEqual({ x: 6, y: 0 });
  });

  it("ignores a column the block wouldn't fit at, and never asks for more than the grid", () => {
    expect(freeSpot([], { w: 4, h: 8 }, 10)).toEqual({ x: 0, y: 0 });
    expect(freeSpot([], { w: 20, h: 8 })).toEqual({ x: 0, y: 0 });
  });
});

describe("problems with where blocks are", () => {
  it("names a block that reaches past the last column", () => {
    expect(placementProblems([block("kpi", 10, 0, 3, 8)])).toEqual([
      "kpi reaches past the 12th column: x 10 + w 3 is more than 12.",
    ]);
  });

  it("names each pair that overlaps, and the next free row", () => {
    const problems = placementProblems([
      block("trend", 0, 0, 6, 16),
      block("kpi", 0, 5, 3, 8),
      block("pie", 6, 0, 6, 12),
    ]);
    expect(problems).toEqual([
      "kpi overlaps trend. The next free y below trend in these columns is 16. Leave out x and y to have it placed.",
    ]);
  });
});

describe("height steps", () => {
  it("rounds a height to the nearest step", () => {
    expect([7, 8, 9, 11].map(snapHeight)).toEqual([8, 8, 10, 12]);
  });

  it("steps from an odd height to the even one beside it first", () => {
    expect(stepHeight(8, 1)).toBe(10);
    expect(stepHeight(8, -2)).toBe(4);
    expect(stepHeight(9, 1)).toBe(10);
    expect(stepHeight(9, -1)).toBe(8);
    expect(stepHeight(9, 0)).toBe(9);
  });
});
