import { expect, it } from "bun:test";
import { barSlot } from "./bar-geometry.ts";

it("shares a band between a group's bars, closing the gaps when it is narrow", () => {
  const slots = (bandWidth: number, seriesCount: number) =>
    Array.from({ length: seriesCount }, (_, seriesIndex) =>
      barSlot({ seriesCount, seriesIndex, bandWidth, stacked: false }),
    );
  expect(slots(44, 2)).toEqual([
    { groupOffset: 0, barWidth: 20 },
    { groupOffset: 24, barWidth: 20 },
  ]);
  const narrow = slots(20, 6);
  expect(narrow[0]?.barWidth).toBeCloseTo(2.5);
  expect(narrow[5]?.groupOffset).toBeCloseTo(17.5);
});

it("gives a stack's bars the whole band", () => {
  expect(barSlot({ seriesCount: 3, seriesIndex: 2, bandWidth: 20, stacked: true })).toEqual({
    groupOffset: 0,
    barWidth: 20,
  });
});
