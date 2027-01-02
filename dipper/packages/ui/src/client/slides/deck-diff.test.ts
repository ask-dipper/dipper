import { starterSlides, type Slides } from "@dipper/core/browser";
import { expect, it } from "bun:test";
import { diffSlidesToOps } from "./deck-diff.ts";

const [first] = starterSlides("Review").slides;
if (first === undefined) {
  throw new Error("A new deck has a slide.");
}
const TITLE = {
  id: "words",
  kind: "text",
  at: { x: 0, y: 0, w: 400, h: 80, z: 1 },
  content: "Hello",
  color: "#112233",
} as const;
const deck = (over: Partial<Slides["slides"][number]> = {}): Slides => ({
  version: 1,
  slides: [{ id: "s1", title: "One", background: "#ffffff", elements: [TITLE], ...over }],
});

it("names only the fields a hand edit changed, and clears the ones it took away", () => {
  const at = { ...TITLE.at, x: 40 };
  const { color: _color, ...plain } = TITLE;
  const { background: _background, ...slide } = deck().slides[0] ?? first;
  expect(diffSlidesToOps(deck(), deck({ elements: [{ ...plain, at }] }))).toEqual([
    { op: "slide.element.update", slide: "s1", id: "words", set: { at, color: null } },
  ]);
  expect(diffSlidesToOps(deck(), { version: 1, slides: [slide] })).toEqual([
    { op: "slide.update", id: "s1", set: { background: null } },
  ]);
  expect(diffSlidesToOps(deck(), deck())).toEqual([]);
});

it("adds a replacement slide before it removes the last one", () => {
  const next: Slides = { version: 1, slides: [{ id: "s2", elements: [] }] };
  expect(diffSlidesToOps(deck(), next).map(({ op }) => op)).toEqual(["slide.add", "slide.remove"]);
});

it("places an added slide itself, so someone else's added slide can't refuse it", () => {
  const three = (...ids: string[]): Slides => ({
    version: 1,
    slides: ids.map((id) => ({ id, elements: [] })),
  });
  const ops = diffSlidesToOps(three("a", "b", "c"), three("a", "new", "b", "c"));
  expect(ops).toEqual([{ op: "slide.add", slide: { id: "new", elements: [] }, at: 1 }]);
  expect(diffSlidesToOps(three("a", "b"), three("a", "b", "new", "more"))).toEqual([
    { op: "slide.add", slide: { id: "new", elements: [] } },
    { op: "slide.add", slide: { id: "more", elements: [] } },
  ]);
  const moved = diffSlidesToOps(three("a", "b", "c"), three("c", "new", "a"));
  expect(moved.at(-1)).toEqual({ op: "slide.reorder", order: ["c", "new", "a"] });
});

it("records the theme a deck was given, and leaves it alone when only the look changed", () => {
  const themed = { ...deck(), theme: { ink: "#111111" }, themeId: "night" };
  const set = { op: "slide.theme.set", theme: { ink: "#111111" } } as const;
  expect(diffSlidesToOps(deck(), themed)).toEqual([{ ...set, themeId: "night" }]);
  expect(diffSlidesToOps({ ...themed, theme: {} }, themed)).toEqual([set]);
  expect(diffSlidesToOps(themed, { ...deck(), theme: themed.theme })).toEqual([
    { ...set, themeId: null },
  ]);
});
