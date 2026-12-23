// Color math for chart palettes, all through culori: parsing, WCAG contrast, and color-blindness
// simulation (concept/themes.md). A theme's custom colors are kept as rounded `oklch(L C H)`
// strings, the format shadcn and Bklit use, so every check runs on the exact value a browser gets.
import {
  differenceCiede2000,
  displayable,
  filterDeficiencyDeuter,
  filterDeficiencyProt,
  filterDeficiencyTrit,
  oklch,
  parse,
  wcagContrast,
  type Color,
} from "culori";

/** Hex (#rgb or #rrggbb) or `oklch(L C H)` without alpha, the forms a theme file accepts. */
const FORMAT = /^(#[0-9a-f]{3}|#[0-9a-f]{6}|oklch\([^()/]*\))$/i;

const round = (value: number, places: number): number => Number(value.toFixed(places));

/**
 * Parses a hex or `oklch(L C H)` color into a rounded `oklch(...)` string. Returns undefined for
 * anything else, including colors outside sRGB, which screens would show differently.
 */
export function toOklch(input: string): string | undefined {
  const color = FORMAT.test(input) ? parse(input) : undefined;
  if (color === undefined || !displayable(color)) {
    return undefined;
  }
  const { l, c, h } = oklch(color);
  // culori reads `none` as a missing value. Only a gray's hue may be missing.
  if (!Number.isFinite(l) || !Number.isFinite(c)) {
    return undefined;
  }
  const chroma = round(c, 4);
  const hue = chroma === 0 ? 0 : round(h ?? 0, 2);
  return `oklch(${String(round(l, 4))} ${String(chroma)} ${String(hue)})`;
}

/**
 * The WCAG contrast ratio of two colors, from 1:1 to 21:1, which the palette checks and the
 * accent presets' test both measure with.
 */
export function contrastRatio(one: string, other: string): number {
  return wcagContrast(one, other);
}

type Vision = "normal vision" | "protanopia" | "deuteranopia" | "tritanopia";

/**
 * How far apart, in CIEDE2000, two chart colors must be to tell apart, by their positions in a
 * palette (the 8 series, then Other) and the kind of vision. These are the look-and-feel
 * prototype's thresholds (prototypes/look-and-feel/scripts/theme-check.mjs), which its palette was
 * tuned and approved against. A difference of about 2.3 is just noticeable between touching
 * patches; under normal vision every pair needs 12. Under full simulation of each common kind of
 * color blindness, pairs among the first five series need 8, and pairs
 * with a later series or Other need 5.
 */
function minDistance(vision: Vision, a: number, b: number): number {
  if (vision === "normal vision") {
    return 12;
  }
  return a < 5 && b < 5 ? 8 : 5;
}

const SIMULATIONS: readonly (readonly [Vision, (color: Color) => Color])[] = [
  ["normal vision", (color) => color],
  ["protanopia", filterDeficiencyProt(1)],
  ["deuteranopia", filterDeficiencyDeuter(1)],
  ["tritanopia", filterDeficiencyTrit(1)],
];

const distance = differenceCiede2000();

export interface ClosePair {
  /** Positions in the list given, first one lower. */
  readonly a: number;
  readonly b: number;
  readonly vision: Vision;
  readonly distance: number;
  /** The distance this pair needs under this vision. */
  readonly min: number;
}

function read(color: string): Color {
  const parsed = parse(color);
  if (parsed === undefined) {
    throw new Error(`Not a color: ${color}`);
  }
  return parsed;
}

/** Every pair of colors closer than minDistance for some kind of vision. */
export function closePairs(colors: readonly string[]): ClosePair[] {
  const parsed = colors.map(read);
  return SIMULATIONS.flatMap(([vision, simulate]) => {
    const seen = parsed.map(simulate);
    return seen.flatMap((first, a) =>
      seen
        .map((second, b) => ({
          a,
          b,
          vision,
          distance: distance(first, second),
          min: minDistance(vision, a, b),
        }))
        .filter((pair) => pair.b > a && pair.distance < pair.min),
    );
  });
}
