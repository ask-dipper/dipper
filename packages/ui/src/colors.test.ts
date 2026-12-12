// No hard-coded colors (concept/interface.md, "Built from"): every color comes from the
// --theme-* tokens in client/styles.css, so a theme or a mode changes all of them at once.
//
// The scan covers the UI and charts sources and the two HTML pages, comments aside:
// - Vendored code (src/vendor) is included. It is Dipper's own code now, and a color written
//   there would ignore the theme like any other. ALLOWED lists its few exceptions.
// - Tests are left out, since they name made-up colors to check that tokens pass through.
// - client/styles.css may write colors, but only as the value of a --theme-* token.
import { describe, expect, it } from "bun:test";
import { readStyleSource as read, styleSources } from "../test/client/style-sources.ts";

const TOKENS = "ui/src/client/styles.css";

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

describe("the scan", () => {
  it.each([
    'fill="#fff"',
    "color: #1F2430;",
    "background: #d9574f80",
    "rgb(16 24 40 / 0.04)",
    '"--chart-1": "oklch(0.511 0.2 261.4)"',
    'className="text-red-500"',
    'className="hover:bg-slate-50 p-2"',
    'className="bg-white"',
    'stopColor="white"',
  ])("finds the color in %s", (text) => {
    expect(findColors(text)).toHaveLength(1);
  });

  it.each([
    'fill="var(--theme-accent)"',
    'className="bg-card text-muted-foreground fill-brand shadow-card"',
    "color-mix(in oklab, var(--chart-1) 40%, transparent)",
    "Dipper can&#39;t draw this.",
    "// Fixed in #226, where the fill was #fff.",
    "/* rgb(0 0 0) */ const a = 1;",
    'className="text-right text-base border-t whitespace-nowrap"',
    "The background is white in light mode.",
  ])("finds no color in %s", (text) => {
    expect(findColors(text)).toEqual([]);
  });

  it("names the line of each color", () => {
    expect(findColors('const a = 1;\n/* one\n two */\nconst b = "#fff";')).toEqual(["4: #fff"]);
  });
});

describe("the interface's colors", () => {
  it("scans the components, the vendored code, and the pages", () => {
    const files = sourceFiles();
    expect(files).toContain("ui/src/client/shell/top-bar.tsx");
    expect(files).toContain("ui/src/vendor/shadcn/button.tsx");
    expect(files).toContain("charts/src/grid.tsx");
    expect(files).toContain("ui/index.html");
    expect(files).toContain(TOKENS);
    expect(files).not.toContain("ui/src/colors.test.ts");
  });

  it("come from the theme's tokens, never from a color written in a file", () => {
    const found = sourceFiles()
      .filter((file) => file !== TOKENS)
      .flatMap((file) => findColors(read(file), ALLOWED[file]).map((color) => `${file}:${color}`));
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
  const css = read(TOKENS);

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
