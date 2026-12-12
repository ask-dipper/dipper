import { wcagContrast } from "culori";
import { describe, expect, it } from "bun:test";
import { modeProblems, resolvePalette } from "./palette-check.ts";
import { CHART_BACKGROUNDS, MODES, OTHER, PALETTES, type Palette } from "./palette.ts";

const dipper: Palette = PALETTES.get("dipper") ?? { light: [], dark: [] };

/**
 * A custom palette that passes in both modes: dipper's light colors, which also keep 3:1 against
 * the dark chart background, with a lighter blue in place of the deep water blue, which doesn't,
 * and a brown in place of slate, which looks like dark mode's Other.
 */
const SWAPS: ReadonlyMap<number, string> = new Map([
  [0, "#5296e8"],
  [6, "#99624a"],
]);
const custom: readonly string[] = dipper.light.map((color, index) => SWAPS.get(index) ?? color);

/** The custom palette with one color swapped out, by 1-based position. */
function customWith(position: number, color: string): string[] {
  return custom.map((original, index) => (index === position - 1 ? color : original));
}

describe("every named palette", () => {
  const cases = [...PALETTES].flatMap(([name, palette]) =>
    MODES.map((mode) => ({ name, mode, colors: palette[mode] })),
  );

  it.each(cases)(
    "$name passes every check in $mode mode, Other included, under each kind of vision",
    ({ mode, colors }) => {
      expect(modeProblems(colors, colors, mode)).toEqual([]);
    },
  );
});

describe("Other", () => {
  it("has at least 3:1 contrast against its mode's chart background, since palette checks skip it", () => {
    for (const mode of MODES) {
      expect(wcagContrast(OTHER[mode], CHART_BACKGROUNDS[mode])).toBeGreaterThanOrEqual(3);
    }
  });
});

describe("resolvePalette", () => {
  it("uses the dipper palette when the theme sets none", () => {
    expect(resolvePalette(undefined)).toEqual({ value: dipper });
    expect(resolvePalette("dipper")).toEqual({ value: dipper });
  });

  it("uses 8 custom colors in both modes, as OKLCH, once they pass against both backgrounds", () => {
    const resolved = resolvePalette(custom);
    const colors = "value" in resolved ? resolved.value.light : [];
    expect(colors).toHaveLength(8);
    expect(colors[0]).toMatch(/^oklch\(0\.6\d* 0\.1\d* 254\.\d+\)$/);
    expect(resolved).toEqual({ value: { light: colors, dark: colors } });
  });

  it("refuses text that isn't a hex or oklch color, a translucent color, or one outside sRGB", () => {
    const resolved = resolvePalette(
      customWith(2, "orange").map((color, index) =>
        index === 3 ? "oklch(0.6 0.1 200 / 0.5)" : index === 5 ? "oklch(0.6 0.4 200)" : color,
      ),
    );
    expect(resolved).toEqual({
      problems: [
        'Palette color 2, "orange", isn\'t a hex color or an oklch(L C H) color in sRGB.',
        'Palette color 4, "oklch(0.6 0.1 200 / 0.5)", isn\'t a hex color or an oklch(L C H) color in sRGB.',
        'Palette color 6, "oklch(0.6 0.4 200)", isn\'t a hex color or an oklch(L C H) color in sRGB.',
      ],
    });
  });

  it("refuses an oklch color whose lightness or chroma is none", () => {
    expect(resolvePalette(customWith(1, "oklch(none 0 0)"))).toEqual({
      problems: [
        'Palette color 1, "oklch(none 0 0)", isn\'t a hex color or an oklch(L C H) color in sRGB.',
      ],
    });
  });

  it("rejects a color with too little contrast against a chart background, naming the mode and ratio", () => {
    expect(resolvePalette(customWith(3, "#ffd700"))).toEqual({
      problems: [
        "Palette color 3, #ffd700, has 1.4:1 contrast against the light chart background. Chart colors need at least 3:1.",
      ],
    });
    expect(resolvePalette(customWith(3, "#1c1c5c"))).toEqual({
      problems: [
        "Palette color 3, #1c1c5c, has 1.13:1 contrast against the dark chart background. Chart colors need at least 3:1.",
      ],
    });
  });

  it("rejects two colors that look alike under simulated color blindness, naming the pair", () => {
    // Sage and a rose of its lightness: far apart for most people, close without green cones.
    expect(resolvePalette(customWith(2, "#ab5061"))).toEqual({
      problems: [
        "Palette colors 2, #ab5061, and 3, #548264, look alike under deuteranopia (distance 3.9; needs 8).",
      ],
    });
  });

  it("rejects a color that looks like Other's gray, naming the mode", () => {
    expect(resolvePalette(customWith(8, "#7f7f7f"))).toEqual({
      problems: [
        "Palette colors 8, #7f7f7f, and Other, #8e949d in light mode, look alike under normal vision (distance 8.7; needs 12).",
        "Palette colors 8, #7f7f7f, and Other, #606773 in dark mode, look alike under normal vision (distance 11.6; needs 12).",
      ],
    });
  });
});
