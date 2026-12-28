import { expect, it } from "bun:test";
import { fitted, pull, roomy, scaleOf, zoomOf } from "./frames.ts";
const area = { w: 1080, h: 640 };
const frame = { x: 170, y: 94, w: 780, h: 480 };
it("keeps a saved window intact while fitting it onto a smaller screen", () => {
  const small = fitted(frame, { w: 380, h: 540 });
  expect(small).toEqual({ x: 16, y: 60, w: 364, h: 480 });
  expect(fitted(frame, area)).toEqual(frame);
  expect(pull(frame, area, "move", -900, 900)).toEqual({ ...frame, x: 0, y: 160 });
  expect(roomy({ w: 2560, h: 1400 })).toEqual({ w: 1240, h: 860, x: 660, y: 270 });
});

it("zooms a window out to a laptop page's width, but never past reading", () => {
  expect(zoomOf(roomy({ w: 1500, h: 796 }).w)).toBeCloseTo(0.861, 3);
  expect([440, 1152, 1440, 2400].map(zoomOf)).toEqual([0.8, 0.8, 1, 1]);
});

it("scales the grid up to fill a big screen, by its tighter side and only so far", () => {
  expect(scaleOf({ w: 0, h: 0 })).toBe(1);
  expect(scaleOf({ w: 1424, h: 780 })).toBe(1);
  expect(scaleOf({ w: 1488 * 1.2, h: 2000 })).toBeCloseTo(1.2);
  expect(scaleOf({ w: 2544, h: 792 * 1.1 })).toBeCloseTo(1.1);
  expect(scaleOf({ w: 3824, h: 2000 })).toBe(1.5);
});

function untouched(edge: string, box: typeof frame) {
  const { x, y, w, h } = box;
  const sides = { n: y, w: x, s: y + h, e: x + w };
  return Object.fromEntries(Object.entries(sides).filter(([name]) => !edge.includes(name)));
}

it("resizes from every edge, keeping the opposite edges in place", () => {
  for (const edge of ["n", "s", "e", "w", "ne", "nw", "se", "sw"]) {
    for (const dx of [-5000, 25, 5000]) {
      for (const dy of [-5000, 25, 5000]) {
        const moved = pull(frame, area, edge, dx, dy);
        const { x, y, w, h } = moved;
        expect(x >= 0 && y >= 0 && x + w <= area.w && y + h <= area.h).toBe(true);
        expect(w >= 440 && h >= 280).toBe(true);
        expect(untouched(edge, moved)).toEqual(untouched(edge, frame));
      }
    }
  }
});
