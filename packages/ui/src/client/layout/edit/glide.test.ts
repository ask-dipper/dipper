// How far each component glides (concept/apps.md#layout): from its old box to its new one, by id.
import { describe, expect, it } from "bun:test";
import { deltas, type Box } from "./glide.ts";

const box = (left: number, top: number, width = 300, height = 144): Box => ({
  left,
  top,
  width,
  height,
});

describe("deltas", () => {
  it("slides a component that moved from where it was", () => {
    const before = new Map([["a", box(0, 0)]]);
    const after = new Map([["a", box(316, 160)]]);
    expect(deltas(before, after)).toEqual(new Map([["a", { dx: -316, dy: -160 }]]));
  });

  it("leaves alone a component that stayed put, even by a fraction of a pixel", () => {
    const before = new Map([["a", box(0, 0)]]);
    expect(deltas(before, new Map([["a", box(0.4, 0.4)]])).size).toBe(0);
  });

  it("fades in a component that moved and changed size, since its size snaps", () => {
    const before = new Map([["a", box(0, 0)]]);
    const after = new Map([["a", box(316, 0, 142)]]);
    expect(deltas(before, after)).toEqual(new Map([["a", "enter"]]));
  });

  it("leaves alone a component that only changed size", () => {
    const before = new Map([["a", box(0, 0)]]);
    expect(deltas(before, new Map([["a", box(0, 0, 458)]])).size).toBe(0);
  });

  it("gives nothing to a component that wasn't drawn before, or isn't any more", () => {
    const before = new Map([["gone", box(0, 0)]]);
    expect(deltas(before, new Map([["new", box(0, 160)]])).size).toBe(0);
  });
});
