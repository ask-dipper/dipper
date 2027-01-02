// Contrast in app.check: text is compared with what is drawn behind it (concept/slides.md).
import { expect, it } from "bun:test";
import { validateWorkspaceTheme } from "./slides-brand.ts";
import { checkSlideDeck } from "./slides-check.ts";
import type { ShapeElement, SlideElement, SlideTheme, TextElement } from "./slides.ts";

const WHITE = "#ffffff";
const NAVY = "#14213d";
const at = { x: 200, y: 200, w: 400, h: 100, z: 5 };
const words = (set: Partial<TextElement> = {}): TextElement => ({
  ...{ id: "words", kind: "text", at, content: "Hi", color: WHITE },
  ...set,
});
const card = (set: Partial<ShapeElement> = {}): ShapeElement => ({
  ...{ id: "card", kind: "shape", shape: "rect", fill: NAVY },
  at: { x: 100, y: 100, w: 800, h: 400, z: 1 },
  ...set,
});
const picture: SlideElement = {
  id: "photo",
  kind: "image",
  asset: "img-1",
  alt: "",
  at: { x: 0, y: 0, w: 1600, h: 900, z: 1 },
};

/** Whether the words are reported as hard to read. */
const faint = (elements: SlideElement[], theme: SlideTheme = { background: WHITE }): boolean =>
  checkSlideDeck({ version: 1, theme, slides: [{ id: "s1", elements }] }).some(
    ({ code, elementId }) => code === "low_contrast" && elementId === "words",
  );

it("compares text with the topmost filled shape that covers it, and else the slide", () => {
  expect(faint([words()])).toBe(true);
  expect(faint([card(), words()])).toBe(false);
  expect(faint([card(), card({ id: "top", fill: "#eeeeee" }), words()])).toBe(true);
  // A shape drawn over the words, and a line, aren't behind them.
  expect(faint([card({ at: { ...card().at, z: 9 } }), words()])).toBe(true);
  expect(faint([card({ shape: "line" }), words()])).toBe(true);
  expect(faint([card({ opacity: 0 }), words()])).toBe(true);
});

it("takes the text's own background first", () => {
  expect(faint([words({ background: NAVY })])).toBe(false);
  expect(faint([card(), words({ background: "#eeeeee" })])).toBe(true);
});

it("takes the theme's card color, or its accent for a pill, where a shape has no fill", () => {
  const { fill: _fill, ...plain } = card();
  const theme = { background: WHITE, surface: NAVY, accent: "#f2f2f2" };
  expect(faint([plain, words()], theme)).toBe(false);
  expect(faint([{ ...plain, shape: "pill" }, words()], theme)).toBe(true);
  // The workspace's own card color isn't known here, so nothing is claimed.
  expect(faint([plain, words()])).toBe(false);
});

it("claims nothing when a picture or part of a shape makes it unclear", () => {
  expect(faint([picture, words()])).toBe(false);
  const half = card({ at: { x: 100, y: 100, w: 200, h: 400, z: 1 } });
  expect(faint([half, words()])).toBe(false);
  // Faint on both the shape and the slide is faint wherever the words fall.
  expect(faint([{ ...half, fill: "#eeeeee" }, words()])).toBe(true);
  expect(faint([card({ opacity: 0.5 }), words()])).toBe(false);
  expect(faint([picture, card({ fill: "#eeeeee", at: { ...card().at, z: 2 } }), words()])).toBe(
    true,
  );
});

it("checks a theme's footer color as its quiet text is", () => {
  expect(validateWorkspaceTheme({ background: WHITE, footerColor: "#eeeeee" })[0]).toContain(
    "Footer text #eeeeee has low contrast",
  );
  expect(validateWorkspaceTheme({ background: WHITE, footerColor: "#545b69" })).toEqual([]);
});
