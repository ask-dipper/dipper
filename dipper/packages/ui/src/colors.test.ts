// The token sheet, client/tokens.css: the one file that writes a color, a type size, a corner, a
// shadow or a transition's timing. `pnpm check:tokens` keeps those out of every other file. This test keeps the sheet itself
// whole, so a theme or a mode changes every color at once, and the names it gives Tailwind usable.
import { describe, expect, it } from "bun:test";
import { readStyleSource as read, tokens } from "../test/client/style-sources.ts";
import { EASE_CSS, MOVE_MS, QUICK_MS } from "./client/motion.ts";
import { cn } from "./vendor/shadcn/utils.ts";

const TOKENS = "ui/src/client/tokens.css";

/** Whether a value writes a color, such as #1f2430 or rgb(0 0 0 / 0.1). */
const hasColor = (value: string): boolean => /#[0-9a-f]{3,8}\b|\b(?:rgb|hsl|ok)\w*\(/i.test(value);

/** The stylesheet's declarations, as [property, value] pairs. */
function declarations(css: string): [string, string][] {
  return css
    .replaceAll(/\/\*[\s\S]*?\*\//g, "")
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
      .filter(([, value]) => hasColor(value))
      .map(([property]) => property)
      .filter((property) => !property.startsWith("--theme-"));
    expect(written).toEqual([]);
  });

  it("gives dark mode a value for every token that holds a color", () => {
    const [light = "", dark = ""] = css.split(/^\.dark \{$/m);
    const colorTokens = (block: string): string[] =>
      declarations(block)
        .filter(([property, value]) => property.startsWith("--theme-") && hasColor(value))
        .map(([property]) => property);
    // The bird's eye and pupil are the same in both modes.
    const fixed = ["--theme-bird-eye", "--theme-bird-pupil"];
    const lightTokens = colorTokens(light).filter((token) => !fixed.includes(token));
    expect(lightTokens.length).toBeGreaterThan(40);
    expect(colorTokens(dark.split(/^\}$/m)[0] ?? "").toSorted()).toEqual(lightTokens.toSorted());
  });

  // Tailwind's merge takes a size it doesn't know for a color, and drops it when a color follows.
  it("names every size to cn", () => {
    const sizes = [...tokens(":root").keys()].filter((name) => name.startsWith("--theme-size-"));
    expect(sizes.length).toBeGreaterThan(0);
    for (const size of sizes) {
      const name = size.replace("--theme-size-", "");
      expect(read("ui/src/client/tailwind-theme.css")).toContain(`--text-${name}: var(${size});`);
      expect(cn(`text-${name}`, "text-fg-2")).toBe(`text-${name} text-fg-2`);
    }
  });

  it("times motion as code does", () => {
    const root = tokens(":root");
    expect(root.get("--theme-quick")).toBe(`${String(QUICK_MS)}ms`);
    expect(root.get("--theme-move")).toBe(`${String(MOVE_MS)}ms`);
    expect(root.get("--theme-ease")).toBe(EASE_CSS);
  });
});
