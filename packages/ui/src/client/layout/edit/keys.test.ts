import type { Block } from "@dipper/core/browser";
import { describe, expect, it } from "bun:test";
import { landing } from "@dipper/core/browser";
import type { Edges } from "./gestures.ts";
import { nudged as asked, sized } from "./keys.ts";

const block = (id: string, ...[x, y, w, h]: [number, number, number, number]): Block => ({
  id,
  x,
  y,
  w,
  h,
});

const a = block("a", 0, 0, 4, 8);
const b = block("b", 4, 0, 4, 8);
const table = block("table", 0, 8, 12, 12);
const PAGE = [a, b, table];

/** Where an arrow key leaves a block, once the layout has placed what it asked for. */
function nudged(
  blocks: readonly Block[],
  held: Block,
  key: string,
  big: boolean,
): Block | undefined {
  const aim = asked(blocks, held, key, big);
  return aim === undefined ? undefined : landing(blocks, aim);
}

describe("moving with the arrow keys", () => {
  it("moves a column sideways, three with Shift, and stops at the grid's edges", () => {
    expect(nudged(PAGE, b, "ArrowRight", false)).toMatchObject({ x: 5, y: 0 });
    expect(nudged(PAGE, b, "ArrowRight", true)).toMatchObject({ x: 7, y: 0 });
    expect(nudged(PAGE, block("b", 8, 0, 4, 8), "ArrowRight", false)).toMatchObject({ x: 8 });
    expect(nudged(PAGE, a, "ArrowLeft", true)).toEqual(a);
  });

  it("moves down past the next component below, and stays when there is none", () => {
    expect(nudged(PAGE, a, "ArrowDown", false)).toMatchObject({ x: 0, y: 20 });
    expect(nudged(PAGE, table, "ArrowDown", false)).toEqual(table);
  });

  it("moves up past the component above", () => {
    expect(nudged(PAGE, table, "ArrowUp", true)).toMatchObject({ y: 0 });
    expect(nudged(PAGE, a, "ArrowUp", false)).toEqual(a);
  });

  it("leaves other keys alone", () => {
    expect(nudged(PAGE, a, "Enter", false)).toBeUndefined();
  });
});

describe("resizing with the arrow keys", () => {
  const min = { w: 2, h: 8 };
  const press = (edges: Edges, key: string, big = false) => ({ edges, key, big });

  it("changes the width by the right edge, a column at a time", () => {
    expect(sized(a, press("right", "ArrowRight"), min)).toMatchObject({ w: 5, h: 8 });
    expect(sized(a, press("right", "ArrowLeft", true), min)).toMatchObject({ w: 2 });
    expect(sized(b, press("right", "ArrowRight", true), min)).toMatchObject({ w: 7 });
    expect(sized(block("b", 4, 0, 8, 8), press("right", "ArrowRight"), min)).toMatchObject({
      w: 8,
    });
  });

  it("changes the height by the bottom edge, two rows at a time", () => {
    expect(sized(a, press("bottom", "ArrowDown"), min)).toMatchObject({ w: 4, h: 10 });
    expect(sized(a, press("bottom", "ArrowDown", true), min)).toMatchObject({ h: 14 });
    expect(sized(a, press("bottom", "ArrowUp"), min)).toMatchObject({ h: 8 });
  });

  it("ignores a key that doesn't move the edge", () => {
    expect(sized(a, press("right", "ArrowDown"), min)).toBeUndefined();
    expect(sized(a, press("bottom", "ArrowLeft"), min)).toBeUndefined();
    expect(sized(a, press("corner", "ArrowLeft"), min)).toBeUndefined();
  });
});
