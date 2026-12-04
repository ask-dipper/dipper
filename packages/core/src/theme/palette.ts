// Chart palettes (concept/themes.md): eight series colors plus an Other gray, each with a value
// for light mode and one for dark. A named palette sets both; a client's custom palette is just 8
// colors, used in both modes, which palette-check.ts checks. Browser code imports this module, so
// it does no color math.

export type Mode = "light" | "dark";

export const MODES: readonly Mode[] = ["light", "dark"];

/** A palette's 8 series colors in each mode. */
export interface Palette {
  readonly light: readonly string[];
  readonly dark: readonly string[];
}

/**
 * The chart background in each mode: the card a chart sits on, `--theme-card` in packages/ui's
 * styles.css, whose series.test.ts keeps the two equal.
 */
export const CHART_BACKGROUNDS: Readonly<Record<Mode, string>> = {
  light: "#ffffff",
  dark: "#171a20",
};

/**
 * The gray of values past the eighth series, in each mode. It has 3:1 contrast on its mode's chart
 * background, which palette.test.ts checks, so custom palettes don't need to.
 */
export const OTHER: Readonly<Record<Mode, string>> = { light: "#8e949d", dark: "#606773" };

/**
 * The `dipper` palette: the look-and-feel prototype's series colors
 * (prototypes/look-and-feel/src/styles/tokens.css), as the user approved them, with the first
 * series in Dipper's own water blue in place of a stock sky blue (DESIGN.md, "Bird and water"). Brand red never
 * appears in charts. palette.test.ts proves both modes pass the checks, and packages/ui's
 * series.test.ts keeps styles.css's --theme-series-* tokens equal to these.
 */
const DIPPER: Palette = {
  light: [
    "#1f5fae", // water blue, the deeper shade of the bird's ripple
    "#b8801f", // honey
    "#548264", // sage
    "#7277b5", // lavender
    "#3c8d90", // teal
    "#995b9d", // plum
    "#5c6a7d", // slate
    "#8a7a3a", // olive
  ],
  dark: ["#4f9ef0", "#daa442", "#54946f", "#b2b7fa", "#5fc2c8", "#c07fc4", "#8c9bb2", "#b0a25e"],
};

/** The palette a client gets when its theme sets none. */
export const DEFAULT_PALETTE = DIPPER;

/** Palettes a theme can name. */
export const PALETTES: ReadonlyMap<string, Palette> = new Map([["dipper", DIPPER]]);

/** A theme file's `palette:` setting: a palette name or 8 custom colors. */
export type PaletteSetting = string | readonly string[];

/** Bklit's chart variables for each mode: `--chart-1` to `--chart-8`, then `--chart-other`. */
export function chartVariables(palette: Palette): Record<Mode, Readonly<Record<string, string>>> {
  const variables = (mode: Mode): Record<string, string> => ({
    ...Object.fromEntries(
      palette[mode].map((color, index) => [`--chart-${String(index + 1)}`, color]),
    ),
    "--chart-other": OTHER[mode],
  });
  return { light: variables("light"), dark: variables("dark") };
}
