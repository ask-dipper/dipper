// Reads a client's chart colors from its repo: the theme file that dipper.config.yaml names, and
// colors.yaml. Both are optional; without them charts use the dipper palette and map nothing.
import { readFile } from "node:fs/promises";
import { join, normalize } from "node:path";
import Type from "typebox";
import { ifMissing, type FileReport } from "../repo/files.ts";
import { checkYaml, type Checked } from "../parse.ts";
import { parseColorsFile } from "./colors-file.ts";
import type { SlotMap } from "./result.ts";
import { resolvePalette } from "./palette-check.ts";
import type { Palette } from "./palette.ts";

/** A theme file. For now it sets only the chart palette. */
const ThemeFile = Type.Object(
  {
    palette: Type.Optional(
      Type.Union([
        Type.String({ pattern: "^[a-z][a-z0-9-]*$", description: "A palette name." }),
        Type.Array(Type.String(), { minItems: 8, maxItems: 8, description: "8 custom colors." }),
      ]),
    ),
  },
  { additionalProperties: false },
);

export interface Theme {
  /** The 8 series colors in light and dark mode. */
  readonly palette: Palette;
  readonly slotMap: SlotMap;
}

const COLORS = "colors.yaml";

interface Parts {
  readonly palette: Checked<Palette>;
  /** Undefined when the repo has no colors.yaml. */
  readonly slotMap: Checked<SlotMap> | undefined;
}

async function readPalette(repoDir: string, theme: string): Promise<Checked<Palette>> {
  const text = await readFile(join(repoDir, theme), "utf8").catch(ifMissing(undefined));
  if (text === undefined) {
    return { problems: ["dipper.config.yaml names this theme file, but it doesn't exist."] };
  }
  const file = checkYaml(ThemeFile, text, {});
  return "problems" in file ? file : resolvePalette(file.value.palette);
}

async function readParts(repoDir: string, theme: string | undefined): Promise<Parts> {
  const [palette, slotMap] = await Promise.all([
    theme === undefined ? resolvePalette() : readPalette(repoDir, theme),
    readFile(join(repoDir, COLORS), "utf8").then(parseColorsFile, ifMissing(undefined)),
  ]);
  return { palette, slotMap };
}

const problemsIn = (checked: Checked<unknown>): readonly string[] =>
  "problems" in checked ? checked.problems : [];

function reports(theme: string | undefined, { palette, slotMap }: Parts): FileReport[] {
  return [
    ...(theme === undefined ? [] : [{ file: normalize(theme), problems: problemsIn(palette) }]),
    ...(slotMap === undefined ? [] : [{ file: COLORS, problems: problemsIn(slotMap) }]),
  ];
}

/**
 * Checks the theme file, given its path from dipper.config.yaml when the client sets one, and
 * colors.yaml when the repo has one.
 */
export async function validateTheme(
  repoDir: string,
  theme: string | undefined,
): Promise<FileReport[]> {
  return reports(theme, await readParts(repoDir, theme));
}

/** The client's chart colors. Throws, listing every problem, if the theme or colors.yaml is invalid. */
export async function loadTheme(repoDir: string, theme: string | undefined): Promise<Theme> {
  const parts = await readParts(repoDir, theme);
  const { palette, slotMap = { value: {} } } = parts;
  if ("value" in palette && "value" in slotMap) {
    return { palette: palette.value, slotMap: slotMap.value };
  }
  const lines = reports(theme, parts).flatMap(({ file, problems }) =>
    problems.map((problem) => `${file}: ${problem}`),
  );
  throw new Error(`The client's chart colors are invalid.\n${lines.join("\n")}`);
}
