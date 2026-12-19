// Unit tests for chart tooltip horizontal placement and edge clamping.
import { describe, expect, it } from "bun:test";
import { resolveTooltipLeft } from "./tooltip-box.tsx";

describe("resolveTooltipLeft", () => {
  it("places the tooltip to the right when room fits and flips left near the right edge", () => {
    expect(resolveTooltipLeft(100, 180, 600)).toEqual({ left: 116, flipped: false });
    expect(resolveTooltipLeft(500, 180, 600)).toEqual({ left: 304, flipped: true });
  });

  it("clamps inside container edges on narrow charts instead of clipping past left=0", () => {
    // Point near left half of a narrow 360px chart with a 250px tooltip: more room on the right.
    const leftHalf = resolveTooltipLeft(110, 250, 360);
    expect(leftHalf.flipped).toBe(false);
    expect(leftHalf.left).toBeGreaterThanOrEqual(8);
    expect(leftHalf.left + 250).toBeLessThanOrEqual(352);

    // Point near right half of a narrow 360px chart: flips left and clamps at 8px.
    const rightHalf = resolveTooltipLeft(250, 250, 360);
    expect(rightHalf.flipped).toBe(true);
    expect(rightHalf.left).toBe(8);
  });
});
