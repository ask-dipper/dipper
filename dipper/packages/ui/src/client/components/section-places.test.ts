import { describe, expect, it } from "bun:test";
import type { SectionMark } from "@dipper/core/browser";
import { placeSections, type Plot } from "./section-places.ts";

/** A plot of 400 by 200 from 0 to 100 on each axis, whose every letter is 10 wide. */
const plot: Plot = {
  ...{ width: 400, height: 200 },
  xAt: (value) => value * 4,
  yAt: (value) => 200 - value * 2,
  widthOf: (text) => text.length * 10,
};
const section = (label: string, set: Partial<SectionMark>): SectionMark => ({
  ...{ key: label, label, points: 12, x: {}, y: {} },
  ...set,
});
const placed = (marks: SectionMark[], taken: Parameters<typeof placeSections>[2] = []) =>
  placeSections(marks, plot, taken);

describe("a section's name", () => {
  it("sits in the corner nearest the plot's edges", () => {
    const [topLeft, bottomRight] = placed([
      section("New", { x: { to: 50 }, y: { from: 50 } }),
      section("Old", { x: { from: 50 }, y: { to: 50 } }),
    ]);
    expect(topLeft).toMatchObject({ x: 8, y: 14, anchor: "start", points: "12" });
    expect(bottomRight).toMatchObject({ x: 392, y: 196, anchor: "end" });
  });

  it("sits in the middle between two lines", () => {
    const [middle] = placed([section("Mid", { x: { from: 25, to: 75 } })]);
    expect(middle).toMatchObject({ x: 200, anchor: "middle" });
  });

  it("moves clear of a line's text", () => {
    const line = { left: 0, right: 100, top: 0, bottom: 14 };
    expect(placed([section("New", { x: { to: 50 } })], [line])[0]?.y).toBe(32);
  });

  it("crosses to its section's other side when it is too short to move down", () => {
    const short = section("Top", { x: { from: 50 }, y: { from: 90 } });
    const line = { left: 330, right: 396, top: 4, bottom: 18 };
    expect(placed([short], [line])[0]).toMatchObject({ x: 208, y: 14, anchor: "start" });
  });

  it("drops its count, then its end, then goes, as its section narrows", () => {
    const narrow = (to: number) => placed([section("Slow sellers", { x: { to } })])[0];
    expect(narrow(35)).toMatchObject({ label: "Slow sellers", points: undefined });
    expect(narrow(20)?.label).toBe("Slow…");
    expect(narrow(10)).toBeUndefined();
  });
});
