// Three shadows and no others (DESIGN.md, "Elevation & Depth"): card, pop, and panel, which are
// --theme-shadow-* tokens in client/styles.css and darken in dark mode. Tailwind's own sizes, such
// as shadow-md, are a fixed black that no theme or mode changes, so no file may use one.
//
// The scan covers every source file of the package, vendored code included, tests aside.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const PACKAGE = fileURLToPath(new URL("..", import.meta.url));

/** Tailwind's own shadow sizes, with or without a variant in front, and its bare `shadow`. */
const STOCK =
  /(?<![\w-])(?:inset-|drop-)?shadow(?:-(?:2xs|xs|sm|md|lg|xl|2xl|inner))?(?![\w-]|\s*[:=(.,])/g;

/** A shadow written out where a token belongs, as a style or an animation's target. */
const WRITTEN = /\b(?:boxShadow|box-shadow)\s*:/g;

/** Each shadow outside the vocabulary in the text, as "line: shadow". */
function findShadows(text: string): string[] {
  return text.split("\n").flatMap((line, index) => {
    // A comment may name a shadow. A class list is always in a string.
    const code = line.replace(/^\s*(?:\/\/|\/?\*).*$/, "");
    const classes = [...code.matchAll(/["'`]([^"'`]*)["'`]/g)].map(([, inside]) => inside ?? "");
    const stock = classes.flatMap((list) => list.match(STOCK) ?? []);
    return [...stock, ...(code.match(WRITTEN) ?? [])].map(
      (shadow) => `${String(index + 1)}: ${shadow}`,
    );
  });
}

/** The package's source files, as paths from the package's folder. */
function sourceFiles(): string[] {
  return readdirSync(`${PACKAGE}/src`, { recursive: true, encoding: "utf8" })
    .map((file) => `src/${file.replaceAll("\\", "/")}`)
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
    .toSorted();
}

describe("the scan", () => {
  it.each([
    'className="rounded-md shadow-md"',
    'className="data-[held=move]:shadow-xl"',
    '"border bg-background shadow-xs hover:bg-accent"',
    'className="shadow"',
    'className="drop-shadow-lg"',
    'whileHover: { scale: 1.15, boxShadow: "var(--theme-shadow-pop)" },',
  ])("finds the shadow in %s", (text) => {
    expect(findShadows(text)).toHaveLength(1);
  });

  it.each([
    'className="rounded-card bg-card shadow-card"',
    'className="shadow-pop hover:shadow-panel"',
    'className="shadow-chart-tooltip"',
    'className="border-0 shadow-none"',
    'className="[&_td]:shadow-[inset_0_1px_0_var(--color-border)]"',
    'className="transition-shadow transition-[color,box-shadow]"',
    "// Was shadow-lg, a fixed black.",
    'const shadow = "none";',
  ])("finds no shadow in %s", (text) => {
    expect(findShadows(text)).toEqual([]);
  });
});

describe("the interface's shadows", () => {
  it("scans the components and the vendored code", () => {
    const files = sourceFiles();
    expect(files).toContain("src/client/components/frame.tsx");
    expect(files).toContain("src/vendor/shadcn/popover.tsx");
    expect(files).toContain("src/client/charts/markers/marker-group.tsx");
    expect(files).not.toContain("src/shadows.test.ts");
  });

  it("are the card, pop, and panel tokens, never one of Tailwind's sizes or one written out", () => {
    const found = sourceFiles().flatMap((file) =>
      findShadows(readFileSync(`${PACKAGE}/${file}`, "utf8")).map((shadow) => `${file}:${shadow}`),
    );
    expect(found).toEqual([]);
  });
});
