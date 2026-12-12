import { describe, expect, it } from "bun:test";
import { closePairs } from "./color.ts";

describe("closePairs", () => {
  // Lavender and plum, the prototype's light series 4 and 6, are 8.0 apart under protanopia and 5.2
  // under deuteranopia.
  const lavender = "#7277b5";
  const plum = "#995b9d";
  const between = ["#5296e8", "#b8801f", "#548264"];

  it("lets a pair pass at 5 under color blindness when either color is past the fifth series", () => {
    expect(closePairs([...between, lavender, "#3c8d90", plum])).toEqual([]);
  });

  it("holds the same pair to 8 when both colors are among the first five", () => {
    const pairs = closePairs([lavender, plum]);
    expect(pairs.map(({ a, b, vision, min }) => ({ a, b, vision, min }))).toEqual([
      { a: 0, b: 1, vision: "protanopia", min: 8 },
      { a: 0, b: 1, vision: "deuteranopia", min: 8 },
    ]);
    expect(pairs.map(({ distance }) => distance.toFixed(2))).toEqual(["7.96", "5.19"]);
  });
});
