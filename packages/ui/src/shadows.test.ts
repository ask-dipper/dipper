// Three shadows and no others (DESIGN.md, "Elevation & Depth"): card, pop, and panel, which are
// --theme-shadow-* tokens in client/styles.css and darken in dark mode. Tailwind's own sizes, such
// as shadow-md, are a fixed black that no theme or mode changes, so no file may use one.
//
// The scan covers UI and charts source files, including vendored code.
import { describe, expect, it } from "bun:test";
import { readStyleSource, styleSources } from "../test/client/style-sources.ts";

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

/** TypeScript files that can use a shadow in a class or style prop. */
function sourceFiles(): string[] {
  return styleSources().filter((file) => !file.endsWith(".css"));
}

describe("the interface's shadows", () => {
  it("flags a fixed shadow alongside a theme token", () => {
    const sample = 'className="shadow-card hover:shadow-lg"\nstyle={{ boxShadow: "none" }}';
    expect(findShadows(sample)).toEqual(["1: shadow-lg", "2: boxShadow:"]);
  });

  it("are the card, pop, and panel tokens, never one of Tailwind's sizes or one written out", () => {
    const found = sourceFiles().flatMap((file) =>
      findShadows(readStyleSource(file)).map((shadow) => `${file}:${shadow}`),
    );
    expect(found).toEqual([]);
  });
});
