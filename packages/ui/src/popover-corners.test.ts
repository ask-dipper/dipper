// Popovers take one corner, the control's 12px (DESIGN.md, "popover" and "Shapes"). The vendored
// PopoverContent sets it, so no popover in the app sets a corner of its own.
//
// The scan covers every source file of the package, tests aside.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "bun:test";

const PACKAGE = fileURLToPath(new URL("..", import.meta.url));

const OPENING = "<PopoverContent";

/** A Tailwind corner class, with or without a variant in front. */
const CORNER = /(?<![\w-])rounded(?:-[\w()[\]-]+)?(?![\w-])/g;

const QUOTES = new Set(['"', "'", "`"]);
const BRACES = new Map([
  ["{", 1],
  ["}", -1],
]);

/** The opening tag that starts at `start`: up to the first `>` outside braces and strings. */
function openingTag(text: string, start: number): string {
  let depth = 0;
  let quote = "";
  for (let index = start; index < text.length; index += 1) {
    const char = text.charAt(index);
    if (quote !== "") {
      quote = char === quote ? "" : quote;
      continue;
    }
    quote = QUOTES.has(char) ? char : "";
    depth += BRACES.get(char) ?? 0;
    if (char === ">" && depth === 0) {
      return text.slice(start, index + 1);
    }
  }
  return text.slice(start);
}

/** Each corner a PopoverContent in the text sets for itself. */
function findCorners(text: string): string[] {
  const corners: string[] = [];
  let start = text.indexOf(OPENING);
  while (start !== -1) {
    const classes = [...openingTag(text, start).matchAll(/className=["'`{]([^"'`}]*)/g)];
    corners.push(...classes.flatMap(([, list]) => (list ?? "").match(CORNER) ?? []));
    start = text.indexOf(OPENING, start + OPENING.length);
  }
  return corners;
}

/** The package's source files, as paths from the package's folder. */
function sourceFiles(): string[] {
  return readdirSync(`${PACKAGE}/src`, { recursive: true, encoding: "utf8" })
    .map((file) => `src/${file.replaceAll("\\", "/")}`)
    .filter((file) => file.endsWith(".tsx") && !file.endsWith(".test.tsx"))
    .toSorted();
}

describe("the scan", () => {
  it.each([
    '<PopoverContent align="start" className="w-80 rounded-card">',
    '<PopoverContent\n  align="start"\n  className="w-auto rounded-(--theme-radius-control) p-0"\n>',
    '<PopoverContent onOpenAutoFocus={(event) => { stop(event); }} className="rounded-none">',
  ])("finds the corner in %s", (text) => {
    expect(findCorners(text)).toHaveLength(1);
  });

  it.each([
    '<PopoverContent align="end" className="w-80 p-0">',
    "<PopoverContent>{children}</PopoverContent>",
    '<PopoverContent className="w-80">\n  <div className="rounded-card" />\n</PopoverContent>',
  ])("finds no corner in %s", (text) => {
    expect(findCorners(text)).toEqual([]);
  });
});

describe("the popovers' corners", () => {
  it("are the control's, in the vendored popover", () => {
    const vendored = readFileSync(`${PACKAGE}/src/vendor/shadcn/popover.tsx`, "utf8");
    expect(vendored.match(CORNER)).toEqual(["rounded-control"]);
  });

  it("are never set by a popover of its own", () => {
    const files = sourceFiles();
    expect(files).toContain("src/client/pages/data/cell-peek.tsx");
    const found = files.flatMap((file) =>
      findCorners(readFileSync(`${PACKAGE}/${file}`, "utf8")).map((corner) => `${file}: ${corner}`),
    );
    expect(found).toEqual([]);
  });
});
