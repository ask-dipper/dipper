// No hard-coded colors (concept/interface.md, "Built from"): every color comes from the
// --theme-* tokens in client/tokens.css, so a theme or a mode changes all of them at once.
//
// The scan covers the UI and charts sources and the two HTML pages, comments aside:
// - Vendored code (src/vendor) is included. It is Dipper's own code now, and a color written
//   there would ignore the theme like any other. ALLOWED lists its few exceptions.
// - Tests are left out, since they name made-up colors to check that tokens pass through.
// - client/tokens.css may write colors, but only as the value of a --theme-* token.
import { describe, expect, it } from "bun:test";
import { readStyleSource as read, styleSources } from "../test/client/style-sources.ts";

const TOKENS = "ui/src/client/tokens.css";

/**
 * Colors that may stay, by file. Keep this list tiny: each entry is a color that never reaches
 * the screen as itself.
 */
const ALLOWED: Readonly<Record<string, readonly string[]>> = {
  // SVG mask stops, where white means "show this part", whatever the theme.
  "charts/src/grid.tsx": ['"white"'],
};

const PALETTE =
  "slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|" +
  "indigo|violet|purple|fuchsia|pink|rose";
const UTILITY =
  "bg|text|border|ring|outline|fill|stroke|decoration|shadow|from|via|to|divide|caret|accent|" +
  "placeholder";
const NAMED = "white|black|red|green|blue|yellow|orange|purple|pink|gray|grey";

const COLORS: readonly RegExp[] = [
  // Hex colors such as #fff or #1f2430, but not an HTML entity such as &#39;.
  /(?<![&\w])#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b/gi,
  // Color functions such as rgb(0 0 0 / 0.1) and oklch(0.5 0.2 260).
  /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/gi,
  // Tailwind's palette classes, such as text-red-500, and bg-white or bg-black.
  new RegExp(String.raw`(?<![\w-])(?:${UTILITY})-(?:${PALETTE})-(?:50|[1-9]00|950)\b`, "g"),
  new RegExp(String.raw`(?<![\w-])(?:${UTILITY})-(?:white|black)\b`, "g"),
  // A named color as a whole value, such as fill="white".
  new RegExp(String.raw`["'\`](?:${NAMED})["'\`]`, "g"),
];

/** The text with its comments blanked, keeping every line where it was. */
function withoutComments(text: string): string {
  return text.replaceAll(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->|(?<![:"'`\w])\/\/.*$/gm, (comment) =>
    comment.replaceAll(/[^\n]/g, ""),
  );
}

/** Each hard-coded color in the text, as "line: color". */
function findColors(text: string, allowed: readonly string[] = []): string[] {
  return withoutComments(text)
    .split("\n")
    .flatMap((line, index) =>
      COLORS.flatMap((pattern) => line.match(pattern) ?? [])
        .filter((color) => !allowed.includes(color))
        .map((color) => `${String(index + 1)}: ${color}`),
    );
}

/** The chart and UI sources, plus the web client and MCP view entry pages. */
function sourceFiles(): string[] {
  return [...styleSources(), "ui/index.html", "ui/view.html"].toSorted();
}

describe("the interface's colors", () => {
  it("flags hard-coded colors, ignoring comments and theme tokens", () => {
    const sample = [
      "/* #fff */",
      '<div className="bg-card hover:text-red-500 border-white" />',
      '<path fill="#123456" stroke="white" />',
      "color: rgb(0 0 0)",
    ].join("\n");
    expect(findColors(sample)).toEqual([
      "2: text-red-500",
      "2: border-white",
      "3: #123456",
      '3: "white"',
      "4: rgb(",
    ]);
  });

  it("come from the theme's tokens, never from a color written in a file", () => {
    const files = sourceFiles().filter((file) => file !== TOKENS);
    expect(files.some((file) => file.startsWith("ui/src/client/"))).toBe(true);
    expect(files.some((file) => file.startsWith("ui/src/vendor/"))).toBe(true);
    expect(files.some((file) => file.startsWith("charts/src/"))).toBe(true);
    const found = files.flatMap((file) =>
      findColors(read(file), ALLOWED[file]).map((color) => `${file}:${color}`),
    );
    expect(found).toEqual([]);
  });

  it("allows only colors that are still there", () => {
    const unused = Object.entries(ALLOWED).flatMap(([file, colors]) =>
      colors.filter((color) => !read(file).includes(color)).map((color) => `${file}: ${color}`),
    );
    expect(unused).toEqual([]);
  });
});

/** The stylesheet's declarations, as [property, value] pairs. */
function declarations(css: string): [string, string][] {
  return withoutComments(css)
    .split(/[;{}]/)
    .flatMap((part): [string, string][] => {
      const [, property, value] = /^\s*([\w-]+)\s*:([\s\S]*)$/.exec(part) ?? [];
      return property === undefined || value === undefined ? [] : [[property, value]];
    });
}

describe("the tokens stylesheet", () => {
  const css = read(TOKENS) + read("ui/src/client/styles.css");
  it("loads the shared token sheet in the host UI", () => {
    expect(read("ui/src/client/styles.css")).toContain('@import "./tokens.css"');
  });

  it("writes colors only as --theme-* tokens, so everything else derives from them", () => {
    const written = declarations(css)
      .filter(([, value]) => findColors(value).length > 0)
      .map(([property]) => property)
      .filter((property) => !property.startsWith("--theme-"));
    expect(written).toEqual([]);
  });

  it("gives dark mode a value for every token that holds a color", () => {
    const [light = "", dark = ""] = css.split(/^\.dark \{$/m);
    const colorTokens = (block: string): string[] =>
      declarations(block)
        .filter(
          ([property, value]) => property.startsWith("--theme-") && findColors(value).length > 0,
        )
        .map(([property]) => property);
    // The bird's eye and pupil are the same in both modes.
    const fixed = ["--theme-bird-eye", "--theme-bird-pupil"];
    const lightTokens = colorTokens(light).filter((token) => !fixed.includes(token));
    expect(lightTokens.length).toBeGreaterThan(40);
    expect(colorTokens(dark.split(/^\}$/m)[0] ?? "").toSorted()).toEqual(lightTokens.toSorted());
  });

  it("uses only tokens it defines", () => {
    const defined = new Set(declarations(css).map(([property]) => property));
    const used = [...css.matchAll(/var\((--theme-[\w-]+)\)/g)].map(([, token]) => token);
    expect(used.filter((token) => token !== undefined && !defined.has(token))).toEqual([]);
  });
});
