// Undo takes back the person's own change and leaves what someone else did since.
import type { Slide, Slides } from "@dipper/core/browser";
import { expect, it } from "bun:test";
import { undoIn } from "./deck-undo.ts";

const words = (id: string, content: string) =>
  ({ id, kind: "text", at: { x: 0, y: 0, w: 100, h: 50 }, content }) as const;
const slide = (id: string, ...elements: Slide["elements"]): Slide => ({ id, elements });
const deck = (...slides: Slide[]): Slides => ({ version: 1, slides });

it("puts back the person's field and keeps someone else's change beside it", () => {
  const before = deck(slide("s1", words("a", "Old"), words("b", "Old")));
  const after = deck(slide("s1", words("a", "Mine"), words("b", "Old")));
  const now = deck(slide("s1", words("a", "Mine"), words("b", "Theirs")));
  expect(undoIn(now, before, after)).toEqual(
    deck(slide("s1", words("a", "Old"), words("b", "Theirs"))),
  );
});

it("changes nothing where someone else changed the same thing since", () => {
  const before = deck(slide("s1", words("a", "Old")));
  const after = deck(slide("s1", words("a", "Mine")));
  const now = deck(slide("s1", words("a", "Theirs")));
  expect(undoIn(now, before, after)).toEqual(now);
});

it("takes out an added slide unless someone has worked on it", () => {
  const before = deck(slide("s1"));
  const after = deck(slide("s1"), slide("s2", words("a", "Mine")));
  expect(undoIn(after, before, after)).toEqual(before);
  const now = deck(slide("s1"), slide("s2", words("a", "Theirs")));
  expect(undoIn(now, before, after)).toEqual(now);
});

it("puts a deleted slide and element back where they were", () => {
  const before = deck(slide("s1", words("a", "A"), words("b", "B")), slide("s2"), slide("s3"));
  const after = deck(slide("s1", words("b", "B")), slide("s3"));
  const now = deck(slide("s1", words("b", "B")), slide("s3"), slide("theirs"));
  const undone = undoIn(now, before, after);
  expect(undone.slides.map(({ id }) => id)).toEqual(["s1", "s2", "s3", "theirs"]);
  expect(undone.slides[0]?.elements.map(({ id }) => id)).toEqual(["a", "b"]);
});

it("puts the order back around a slide someone else added", () => {
  const before = deck(slide("s1"), slide("s2"));
  const after = deck(slide("s2"), slide("s1"));
  const now = deck(slide("s2"), slide("theirs"), slide("s1"));
  const ids = undoIn(now, before, after).slides.map(({ id }) => id);
  expect(ids).toEqual(["s1", "s2", "theirs"]);
});

it("puts back the theme a deck had, with the look", () => {
  const plain: Slides = { version: 1, slides: [{ id: "s1", elements: [] }] };
  const day: Slides = { ...plain, theme: { ink: "#111111" }, themeId: "day" };
  const night: Slides = { ...plain, theme: { ink: "#ffffff" }, themeId: "night" };
  expect(undoIn(night, day, night)).toEqual(day);
  expect(undoIn(day, plain, day)).toEqual({ ...plain, theme: {} });
  expect(undoIn(day, plain, night)).toEqual(day);
});
