// The accent presets (client/theme/accent.ts) are a short, tested list: each must stay readable
// wherever the interface draws the accent, in both modes. This test reads the presets' tokens
// from client/tokens.css and checks the contrast of each pair the interface uses.
import { contrastRatio as contrast } from "@dipper/core";
import { describe, expect, it } from "bun:test";
import {
  readStyleSource,
  styleSources,
  TOKENS_CSS as css,
  tokens,
} from "../test/client/style-sources.ts";
import { ACCENTS } from "./client/theme/accent.ts";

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

describe.each(CASES)("the $accent accent in $mode mode", ({ accent, theme }) => {
  const token = (name: string): string => {
    const value = theme.get(`--theme-${name}`);
    if (value === undefined || !/^#[0-9a-f]{6}$/.test(value)) {
      throw new Error(`tokens.css has no hex --theme-${name}.`);
    }
    return value;
  };
  const preset = (part: string): string => token(`accent-${accent}${part}`);

  // The focus ring is the accent itself (see "the focus ring" below), so it must show against
  // every surface a control sits on.
  it("stands out as a mark and focus ring on every surface", () => {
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
    // A summary card also draws its status and its error on the tint.
    for (const text of ["text", "text-2", "bad"]) {
      expect(contrast(token(text), preset("-tint"))).toBeGreaterThanOrEqual(4.5);
    }
  });

  // The person's chat bubble is the page with a wash of the accent, mixed in sRGB.
  it("keeps text readable on the person's chat bubble", () => {
    const [, percent] = /^(\d+)%$/.exec(theme.get("--theme-bubble-wash") ?? "") ?? [];
    if (percent === undefined) {
      throw new Error("tokens.css has no --theme-bubble-wash as a percentage.");
    }
    const share = Number(percent) / 100;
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
    const thinned = styleSources().filter((file) =>
      /(?:ring|outline)-ring\/\d/.test(readStyleSource(file)),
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
