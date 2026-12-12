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

describe("the popovers' corners", () => {
  it("distinguishes the popover's corners from its children's", () => {
    const sample =
      '<PopoverContent onOpenAutoFocus={() => {}} className="rounded-none"><div className="rounded-card" /></PopoverContent>';
    expect(findCorners(sample)).toEqual(["rounded-none"]);
  });

  it("are the control's, in the vendored popover", () => {
    const vendored = readFileSync(`${PACKAGE}/src/vendor/shadcn/popover.tsx`, "utf8");
    expect(vendored.match(CORNER)).toEqual(["rounded-control"]);
  });

  it("are never set by a popover of its own", () => {
    const files = sourceFiles();
    expect(files.length).toBeGreaterThan(0);
    const found = files.flatMap((file) =>
      findCorners(readFileSync(`${PACKAGE}/${file}`, "utf8")).map((corner) => `${file}: ${corner}`),
    );
    expect(found).toEqual([]);
  });
});
