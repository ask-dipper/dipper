// The checks a chart palette passes (concept/themes.md): each of a custom palette's 8 colors
// against both chart backgrounds, and every pair under each kind of vision. A failing palette is
// rejected, never adjusted.
import type { Checked } from "../parse.ts";
import { closePairs, contrastRatio, toOklch, type ClosePair } from "./color.ts";
import {
  CHART_BACKGROUNDS,
  DEFAULT_PALETTE,
  MODES,
  OTHER,
  PALETTES,
  type Mode,
  type Palette,
  type PaletteSetting,
} from "./palette.ts";

/** WCAG's minimum for non-text marks such as lines, bars, and slices. */
const MIN_CONTRAST = 3;

const LIST = new Intl.ListFormat("en", { type: "conjunction" });

const floor = (value: number, places: number): string =>
  String(Math.floor(value * 10 ** places) / 10 ** places);

/** Too little contrast against the mode's chart background, for the color at a 0-based index. */
function contrastProblems(written: string, color: string, index: number, mode: Mode): string[] {
  const ratio = contrastRatio(color, CHART_BACKGROUNDS[mode]);
  return ratio < MIN_CONTRAST
    ? [
        `Palette color ${String(index + 1)}, ${written}, has ${floor(ratio, 2)}:1 contrast against the ${mode} chart background. Chart colors need at least ${String(MIN_CONTRAST)}:1.`,
      ]
    : [];
}

/** Pairs of colors, Other included, that look alike under some kind of vision. */
function distanceProblems(
  written: readonly string[],
  colors: readonly string[],
  mode: Mode,
): string[] {
  const label = (index: number): string =>
    index < 8
      ? `${String(index + 1)}, ${written[index] ?? ""}`
      : `Other, ${OTHER[mode]} in ${mode} mode`;
  const pairs: ClosePair[] = closePairs([...colors, OTHER[mode]]);
  const byPair = Map.groupBy(pairs, ({ a, b }) => `${String(a)},${String(b)}`);
  return [...byPair.values()].flatMap(([first, ...rest]) => {
    if (first === undefined) {
      return [];
    }
    const visions = [first, ...rest].map(
      ({ vision, distance, min }) =>
        `${vision} (distance ${floor(distance, 1)}; needs ${String(min)})`,
    );
    return [
      `Palette colors ${label(first.a)}, and ${label(first.b)}, look alike under ${LIST.format(visions)}.`,
    ];
  });
}

/**
 * Why 8 series colors fail in one mode: too little contrast against the mode's chart background,
 * or two colors, Other included, that look alike under some kind of vision. `written` is how the
 * theme wrote each color, for the messages.
 */
export function modeProblems(
  written: readonly string[],
  colors: readonly string[],
  mode: Mode,
): string[] {
  return [
    ...colors.flatMap((color, index) =>
      contrastProblems(written[index] ?? color, color, index, mode),
    ),
    ...distanceProblems(written, colors, mode),
  ];
}

function checkCustom(written: readonly string[]): Checked<Palette> {
  const parsed = written.map(toOklch);
  const problems = parsed.flatMap((color, index) =>
    color === undefined
      ? [
          `Palette color ${String(index + 1)}, "${written[index] ?? ""}", isn't a hex color or an oklch(L C H) color in sRGB.`,
        ]
      : MODES.flatMap((mode) => contrastProblems(written[index] ?? color, color, index, mode)),
  );
  const colors = parsed.flatMap((color) => color ?? []);
  if (colors.length === written.length) {
    // Colors that look alike among the 8 do in both modes; only pairs with Other differ by mode.
    problems.push(...new Set(MODES.flatMap((mode) => distanceProblems(written, colors, mode))));
  }
  return problems.length > 0 ? { problems } : { value: { light: colors, dark: colors } };
}

/** The series colors a setting names, or why it can't be used. No setting means `dipper`. */
export function resolvePalette(setting?: PaletteSetting): Checked<Palette> {
  if (setting === undefined) {
    return { value: DEFAULT_PALETTE };
  }
  if (typeof setting !== "string") {
    return checkCustom(setting);
  }
  const named = PALETTES.get(setting);
  if (named === undefined) {
    const names = [...PALETTES.keys()].join(", ");
    return { problems: [`There is no palette named ${setting}. Named palettes: ${names}.`] };
  }
  return { value: named };
}
