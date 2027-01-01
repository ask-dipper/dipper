import { expect, it } from "bun:test";
import { bandTooltipPosition } from "./band-tooltip-position.ts";
const plot = { width: 600, height: 240 };
const popup = { width: 160, height: 40 };
it("uses another stage’s space for a tall band, and falls outside only when necessary", () => {
  expect(
    bandTooltipPosition({ left: 40, right: 290, top: 5, bottom: 235 }, plot, popup).left,
  ).toBeGreaterThanOrEqual(298);
  expect(
    bandTooltipPosition({ left: 0, right: 600, top: 0, bottom: 240 }, plot, popup).top,
  ).toBeGreaterThan(240);
});
