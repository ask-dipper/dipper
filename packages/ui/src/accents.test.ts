// The accent presets (client/theme/accent.ts) are a short, tested list: each must stay readable
// wherever the interface draws the accent, in both modes. This test reads the presets' tokens
// from client/styles.css and checks the contrast of each pair the interface uses.
import { readdirSync, readFileSync } from "node:fs";
import { contrastRatio as contrast } from "@dipper/core";
import { describe, expect, it } from "bun:test";
import { ACCENTS } from "./client/theme/accent.ts";

const css = readFileSync(new URL("client/styles.css", import.meta.url), "utf8").replaceAll(
  /\/\*[\s\S]*?\*\//g,
  "",
);

/** The hex --theme-* tokens of the first block whose selector is exactly the given one. */
function tokens(selector: string): Map<string, string> {
  const start = css.indexOf(`\n${selector} {\n`);
  const body = css.slice(start, css.indexOf("}", start));
  return new Map(
    [...body.matchAll(/(--theme-[\w-]+):\s*(#[0-9a-f]{6});/g)].map(([, name = "", value = ""]) => [
      name,
      value,
    ]),
  );
}

/** The share of the accent in the person's chat bubble, as a percentage. */
function wash(mode: string): number {
  const start = css.indexOf(mode === "dark" ? "\n.dark {\n" : "\n:root {\n");
  const found = /--theme-bubble-wash:\s*(\d+)%;/.exec(css.slice(start, css.indexOf("\n}", start)));
  if (found?.[1] === undefined) {
    throw new Error(`styles.css has no --theme-bubble-wash in ${mode} mode.`);
  }
  return Number(found[1]);
}

/** Two hex colors mixed in sRGB, as color-mix does: `share` of the first, the rest the second. */
function mixed(first: string, second: string, share: number): string {
  const channel = (hex: string, at: number): number => Number.parseInt(hex.slice(at, at + 2), 16);
  const parts = [1, 3, 5].map((at) =>
    Math.round(channel(first, at) * share + channel(second, at) * (1 - share))
      .toString(16)
      .padStart(2, "0"),
  );
  return `#${parts.join("")}`;
}

const CASES = [
  ["light", ":root"],
  ["dark", ".dark"],
].flatMap(([mode = "", selector = ""]) =>
  ACCENTS.map((accent) => ({ mode, accent, theme: tokens(selector) })),
);

describe.each(CASES)("the $accent accent in $mode mode", ({ mode, accent, theme }) => {
  const token = (name: string): string => {
    const value = theme.get(`--theme-${name}`);
    if (value === undefined) {
      throw new Error(`styles.css has no --theme-${name}.`);
    }
    return value;
  };
  const preset = (part: string): string => token(`accent-${accent}${part}`);

  it("stands out as a mark on cards and the page", () => {
    expect(contrast(preset(""), token("card"))).toBeGreaterThanOrEqual(3);
    expect(contrast(preset(""), token("page"))).toBeGreaterThanOrEqual(3);
  });

  // The focus ring is the accent itself (see "the focus ring" below), so it must show against
  // every surface a control sits on.
  it("shows as a focus ring on every surface", () => {
    for (const surface of ["card", "page", "popover", "hover", "sunken", "selected"]) {
      expect(contrast(preset(""), token(surface))).toBeGreaterThanOrEqual(3);
    }
  });

  it("shows the icon drawn on it", () => {
    expect(contrast(preset("-foreground"), preset(""))).toBeGreaterThanOrEqual(3);
  });

  it("reads as text in its strong shade", () => {
    expect(contrast(preset("-strong"), token("card"))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(preset("-strong"), token("page"))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(preset("-strong"), preset("-tint"))).toBeGreaterThanOrEqual(4.5);
  });

  it("keeps text readable on its tint", () => {
    expect(contrast(token("text"), preset("-tint"))).toBeGreaterThanOrEqual(4.5);
  });

  // The person's chat bubble is the page with a wash of the accent, mixed in sRGB.
  it("keeps text readable on the person's chat bubble", () => {
    const share = wash(mode) / 100;
    const bubble = mixed(preset(""), token("page"), share);
    expect(contrast(token("text"), bubble)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(token("text-2"), bubble)).toBeGreaterThanOrEqual(4.5);
  });
});

describe("the person's chat bubble", () => {
  it("is the page with a wash of the accent", () => {
    expect(css.replaceAll(/\s+/g, " ")).toContain(
      "--theme-bubble: color-mix( in srgb, var(--theme-accent) var(--theme-bubble-wash), var(--theme-page) );",
    );
  });
});

describe("the focus ring", () => {
  it("is the accent at full strength", () => {
    expect(css).toContain("--ring: var(--theme-accent);");
  });

  it("is never thinned where a control draws it", () => {
    const root = new URL(".", import.meta.url);
    const thinned = readdirSync(root, { recursive: true, encoding: "utf8" })
      .filter((file) => /\.(?:tsx?|css)$/.test(file) && !file.includes(".test."))
      .filter((file) =>
        /(?:ring|outline)-ring\/\d/.test(readFileSync(new URL(file, root), "utf8")),
      );
    expect(thinned).toEqual([]);
  });
});

describe("the stylesheet", () => {
  const PARTS = ["", "-foreground", "-strong", "-tint"];

  it.each(ACCENTS.filter((accent) => accent !== "coral"))("switches every part to %s", (accent) => {
    const start = css.indexOf(`\n[data-accent="${accent}"] {\n`);
    expect(start).toBeGreaterThan(css.indexOf("\n.dark {\n"));
    const body = css.slice(start, css.indexOf("}", start));
    for (const part of PARTS) {
      expect(body).toContain(`--theme-accent${part}: var(--theme-accent-${accent}${part});`);
    }
  });

  it("has no preset the picker doesn't offer", () => {
    const blocks = [...css.matchAll(/\[data-accent="([\w-]+)"\]/g)].map(([, name]) => name);
    expect(new Set(blocks)).toEqual(new Set(ACCENTS.filter((accent) => accent !== "coral")));
    expect(blocks).toHaveLength(ACCENTS.length - 1);
  });
});
