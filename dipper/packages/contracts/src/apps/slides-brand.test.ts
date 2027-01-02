import { describe, expect, it } from "bun:test";
import { Value } from "typebox/value";
import { SLIDE_LAYOUTS } from "./slides-layouts.ts";
import {
  captureSlideAsLayout,
  createSlideFromWorkspaceLayout,
  EMPTY_SLIDE_LIBRARY,
  resolveWorkspaceLayouts,
} from "./slides-brand.ts";
import { Slide } from "./slides.ts";

const LONGEST_ID = "a".repeat(48);

const captured = (id: string, title: string) =>
  captureSlideAsLayout(createSlideFromWorkspaceLayout("s1", "title", { title }), {
    id,
    label: title,
    description: "",
    overrides: "title",
  });

describe("createSlideFromWorkspaceLayout", () => {
  it("names elements within an element id's length on a slide with the longest id", () => {
    for (const { name } of SLIDE_LAYOUTS) {
      expect(Value.Check(Slide, createSlideFromWorkspaceLayout(LONGEST_ID, name))).toBe(true);
    }
    const library = { ...EMPTY_SLIDE_LIBRARY, layouts: [captured("cover", "Cover")] };
    const slide = createSlideFromWorkspaceLayout(LONGEST_ID, "title", { library });
    expect(Value.Check(Slide, slide)).toBe(true);
    expect(new Set(slide.elements.map(({ id }) => id)).size).toBe(slide.elements.length);
  });

  it("uses the newest override for the name when a layout has two, and lists both", () => {
    const layouts = [captured("cover", "Old cover"), captured("cover_2", "New cover")];
    const library = { ...EMPTY_SLIDE_LIBRARY, layouts };
    const shown = resolveWorkspaceLayouts(library).filter(({ overrides }) => overrides === "title");
    expect(shown.map(({ label }) => label)).toEqual(["Old cover", "New cover"]);
    expect(createSlideFromWorkspaceLayout("s2", "title", { library }).title).toBe("New cover");
    expect(createSlideFromWorkspaceLayout("s2", "cover", { library }).title).toBe("Old cover");
  });
});
