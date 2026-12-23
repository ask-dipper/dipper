import { expect, it } from "bun:test";
import { bandTooltipPosition } from "./band-tooltip-position.ts";
const plot = { width: 600, height: 240 };
const popup = { width: 160, height: 40 };
it("places the popup inside the plot below a high band or above a low one", () => {
  for (const [top, bottom] of [
    [10, 80],
    [170, 230],
  ] as const) {
    const pos = bandTooltipPosition({ left: 40, right: 290, top, bottom }, plot, popup);
    expect(pos.top >= bottom + 8 || pos.top + 40 <= top - 8).toBe(true);
    expect(pos.top).toBeGreaterThanOrEqual(0);
    expect(pos.top + 40).toBeLessThanOrEqual(240);
  }
});
it("uses another stage’s space for a tall band, and falls outside only when necessary", () => {
  expect(
    bandTooltipPosition({ left: 40, right: 290, top: 5, bottom: 235 }, plot, popup).left,
  ).toBeGreaterThanOrEqual(298);
  expect(
    bandTooltipPosition({ left: 0, right: 600, top: 0, bottom: 240 }, plot, popup).top,
  ).toBeGreaterThan(240);
});
