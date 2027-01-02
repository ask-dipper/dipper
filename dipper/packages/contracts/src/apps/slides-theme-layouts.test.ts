// A theme's own layouts (concept/slides.md#layouts-presets-and-brand-styling): which layout a name
// means in a deck, how the lists group them, and how layouts get into a theme.
import { expect, it } from "bun:test";
import { Value } from "typebox/value";
import {
  addLayouts,
  captureSlideAsLayout,
  createSlideFromWorkspaceLayout,
  libraryProblems,
  moveLayouts,
  resolveWorkspaceLayouts,
  starterSlides,
  WorkspaceSlideLibrary,
  type WorkspaceSlideLayout,
} from "./slides-brand.ts";
import type { SlideElement, SlideLayoutName } from "./slides.ts";

const words = (content: string): SlideElement => ({
  id: "words",
  kind: "text",
  role: "title",
  at: { x: 80, y: 80, w: 600, h: 80 },
  content,
});
const layout = (id: string, label: string, overrides?: SlideLayoutName): WorkspaceSlideLayout => ({
  id,
  label,
  description: "",
  ...(overrides === undefined ? {} : { overrides }),
  elements: [words(label)],
});

const LIBRARY: WorkspaceSlideLibrary = {
  version: 1,
  defaultTheme: "night",
  themes: [
    {
      id: "night",
      name: "Night",
      theme: { background: "#14213d", ink: "#ffffff" },
      layouts: [layout("night_cover", "Night cover", "title"), layout("quote", "Night quote")],
    },
    { id: "day", name: "Day", theme: {} },
  ],
  layouts: [
    layout("old_cover", "Old cover", "title"),
    layout("old_section", "Old section", "section"),
    layout("scorecard", "Scorecard"),
  ],
};
const said = (name: string, themeId?: string) =>
  createSlideFromWorkspaceLayout("s1", name, { library: LIBRARY, themeId }).elements.map((each) =>
    each.kind === "text" ? each.content : each.kind,
  );

it("takes a layout from the deck's theme, then the company's, then Dipper's", () => {
  expect(said("title", "night")).toEqual(["Night cover"]);
  expect(said("title", "day")).toEqual(["Old cover"]);
  expect(said("title")).toEqual(["Old cover"]);
  expect(said("section", "night")).toEqual(["Old section"]);
  expect(said("scorecard", "night")).toEqual(["Scorecard"]);
  expect(said("callout", "night").length).toBeGreaterThan(1);
  // A theme deleted since leaves the deck the shared layouts and Dipper's.
  expect(said("title", "gone")).toEqual(["Old cover"]);
});

it("lists the theme's layouts, then the company's, then the ones of Dipper's with no other version", () => {
  const listed = resolveWorkspaceLayouts(LIBRARY, "night");
  expect(listed.slice(0, 5).map(({ id, from }) => [from, id])).toEqual([
    ["theme", "night_cover"],
    ["theme", "quote"],
    ["company", "old_cover"],
    ["company", "old_section"],
    ["company", "scorecard"],
  ]);
  const dippers = listed.filter(({ from }) => from === "dipper").map(({ id }) => id);
  expect(dippers).not.toContain("title");
  expect(dippers).not.toContain("section");
  expect(dippers).toContain("callout");
  expect(resolveWorkspaceLayouts(LIBRARY).some(({ from }) => from === "theme")).toBe(false);
});

it("makes the layout each entry shows, though a shared one has the id of the theme's", () => {
  // The page saves a layout in place of one of Dipper's under that one's own name.
  const shared = [layout("title", "Shared cover", "title"), layout("quote", "Shared quote")];
  const library = { ...LIBRARY, layouts: shared };
  const listed = resolveWorkspaceLayouts(library, "night").filter(({ from }) => from !== "dipper");
  expect(listed.map(({ label }) => label)).toEqual([
    "Night cover",
    "Night quote",
    "Shared cover",
    "Shared quote",
  ]);
  for (const { id, label, from } of listed) {
    const made = createSlideFromWorkspaceLayout("s1", id, { library, themeId: "night", from });
    expect(made.elements).toMatchObject([{ content: label }]);
  }
});

it("keeps the background of the slide a layout was saved from", () => {
  const slide = { id: "s9", background: "#14213d", elements: [words("Dark")] };
  const dark = captureSlideAsLayout(slide, { id: "dark", label: "Dark", description: "" });
  const library = { ...LIBRARY, layouts: [dark] };
  expect(createSlideFromWorkspaceLayout("s1", "dark", { library }).background).toBe("#14213d");
  expect(createSlideFromWorkspaceLayout("s1", "callout", { library }).background).toBeUndefined();
});

it("says when a theme would hold more layouts than it can", () => {
  const layouts = Array.from({ length: 41 }, (_, n) => layout(`l${String(n)}`, "One"));
  expect(libraryProblems({ version: 1, layouts, themes: [] })).toEqual([
    "The company's shared layouts can be 40 at most, and there would be 41.",
  ]);
  const themes = [{ id: "night", name: "Night", theme: {}, layouts }];
  expect(libraryProblems({ version: 1, layouts: [], themes })).toEqual([
    'Theme "Night" can hold 40 layouts, and would have 41.',
  ]);
});

it("starts a new deck in the default theme, with its title layout, and records the theme", () => {
  const deck = starterSlides("October review", LIBRARY);
  expect(deck).toMatchObject({ themeId: "night", theme: { background: "#14213d" } });
  expect(deck.slides[0]).toMatchObject({
    layout: "title",
    title: "October review",
    elements: [{ content: "October review", at: { x: 80, y: 80, w: 600, h: 80 } }],
  });
  const { defaultTheme: _default, ...plain } = LIBRARY;
  expect(starterSlides("October review", plain).themeId).toBeUndefined();
});

it("leaves a card to fill where a layout's chart reads a dataset the deck hasn't got", () => {
  const at = { x: 80, y: 200, w: 600, h: 400 };
  const chart: SlideElement = {
    id: "chart",
    kind: "component",
    at,
    component: { type: "line", title: "Revenue by month", dataset: "sales", x: "m", y: ["r"] },
  };
  const library = {
    ...LIBRARY,
    layouts: [{ ...layout("trend", "Trend"), elements: [chart] }],
  };
  const made = (datasets: readonly string[]) =>
    createSlideFromWorkspaceLayout("s1", "trend", { library, datasets }).elements[0];
  expect(made(["sales"])).toMatchObject({ kind: "component", at });
  expect(made([])).toMatchObject({ kind: "shape", at, label: "Revenue by month" });
});

it("reads a brand file from before themes held layouts as it is", () => {
  const { themes, ...rest } = LIBRARY;
  const old = { ...rest, themes: themes.map(({ layouts: _layouts, ...theme }) => theme) };
  expect(Value.Check(WorkspaceSlideLibrary, old)).toBe(true);
  expect(libraryProblems(old)).toEqual([]);
});

it("moves shared layouts into a theme without losing one already there", () => {
  const library = { ...LIBRARY, layouts: [layout("quote", "Shared quote"), ...LIBRARY.layouts] };
  const moved = moveLayouts(library, { layouts: ["quote", "scorecard"], theme: "night" });
  expect(moved.layouts.map(({ id }) => id)).toEqual(["old_cover", "old_section"]);
  expect(moved.themes[0]?.layouts?.map(({ id, label }) => [id, label])).toEqual([
    ["night_cover", "Night cover"],
    ["quote", "Night quote"],
    ["quote_2", "Shared quote"],
    ["scorecard", "Scorecard"],
  ]);
  expect(moved.themes[1]).toEqual({ id: "day", name: "Day", theme: {} });
});

it("adds layouts to a theme, in place of ones with the same id", () => {
  const added = addLayouts(
    LIBRARY,
    [layout("quote", "New quote"), layout("plan", "Plan")],
    "night",
  );
  expect(added.themes[0]?.layouts?.map(({ label }) => label)).toEqual([
    "Night cover",
    "New quote",
    "Plan",
  ]);
  expect(added.layouts).toBe(LIBRARY.layouts);
  expect(addLayouts(LIBRARY, [layout("plan", "Plan")]).layouts.at(-1)?.label).toBe("Plan");
});

it("says which theme's layout is empty, shares an id, or has a picture one deck keeps", () => {
  const picture: SlideElement = {
    id: "photo",
    kind: "image",
    asset: "img-1",
    alt: "",
    at: { x: 0, y: 0, w: 100, h: 100 },
  };
  const layouts = [
    { ...layout("a", "Empty"), elements: [] },
    layout("b", "First"),
    layout("b", "Second"),
    { ...layout("c", "Photo"), elements: [picture] },
  ];
  const problems = libraryProblems({
    version: 1,
    layouts: [],
    themes: [{ id: "night", name: "Night", theme: {}, layouts }],
  }).join(" ");
  expect(problems).toContain('Layout "Empty" in theme "Night" has no elements');
  expect(problems).toContain('Theme "Night" has two layouts with the id b');
  expect(problems).toContain('Layout "Photo" in theme "Night" has a picture that only one deck');
});
