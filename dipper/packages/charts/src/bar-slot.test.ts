import { expect, it } from "bun:test";
import { barSlot } from "./bar-slot.ts";

it("fills the band with grouped bars, and narrows the gap when the band is narrow", () => {
  for (const [band, gap] of [
    [100, 4],
    [8, 1],
  ] as const) {
    const slots = [0, 1, 2].map((index) => barSlot(band, 3, index, false));
    const [first, second, last] = slots;
    expect((second?.offset ?? 0) - (first?.width ?? 0)).toBeCloseTo(gap);
    expect((last?.offset ?? 0) + (last?.width ?? 0)).toBeCloseTo(band);
  }
});

it("gives a stacked bar, or the only one, the whole band", () => {
  expect(barSlot(40, 3, 2, true)).toEqual({ offset: 0, width: 40 });
  expect(barSlot(40, 1, 0, false)).toEqual({ offset: 0, width: 40 });
});
