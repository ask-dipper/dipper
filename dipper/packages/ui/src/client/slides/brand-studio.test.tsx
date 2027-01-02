// The brand studio (concept/slides.md#layouts-presets-and-brand-styling): a theme replaces the deck's
// look, and the company's default, logo and fonts are kept with the brand.
import type {
  ResolvedSlideLayout,
  Slide,
  SlideElement,
  SlideTheme,
  WorkspaceSlideLibrary,
} from "@dipper/core/browser";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "bun:test";
import type { AddBrandFile, AddBrandFont } from "./brand-files.ts";
import type { BrandChange } from "./brand-change.ts";
import { BrandStudioPanel } from "./brand-studio.tsx";
import type { SlideImages } from "./slide-images.ts";

afterEach(cleanup);

const LIBRARY: WorkspaceSlideLibrary = {
  version: 1,
  themes: [{ id: "acme", name: "Acme", theme: { accent: "#112233" } }],
  layouts: [],
};

interface Opened {
  readonly slides?: Slide[];
  readonly themeId?: string;
  readonly images?: SlideImages;
  readonly tab?: "themes" | "layouts";
}

function open(
  theme: SlideTheme,
  library = LIBRARY,
  { slides = [], themeId, images = new Map(), tab }: Opened = {},
) {
  const applied = vi.fn<(theme: SlideTheme, themeId?: string) => void>();
  const used = vi.fn<(themeId: string) => void>();
  const added = vi.fn<(layout: ResolvedSlideLayout) => void>();
  const changed: WorkspaceSlideLibrary[] = [];
  const add = vi.fn<AddBrandFile>(async (file) => Promise.resolve({ ...file, id: "brand-1" }));
  const addFont = vi.fn<AddBrandFont>(async () => Promise.resolve());
  render(
    <BrandStudioPanel
      deck={{ version: 1, theme, slides, ...(themeId === undefined ? {} : { themeId }) }}
      activeSlideId={slides[0]?.id}
      previews={{ library, themeId, context: { theme, images }, readBrandFile: undefined }}
      initialTab={tab}
      onApplyTheme={applied}
      onUseTheme={used}
      onChangeLibrary={async (change: BrandChange) => {
        const next = change(library);
        changed.push(next);
        return Promise.resolve(next);
      }}
      onAddFile={add}
      onAddFont={addFont}
      onAddSlide={added}
      onClose={() => undefined}
    />,
  );
  return { applied, used, added, changed, add, addFont };
}

const choose = async (theme: string, action: string) => {
  fireEvent.keyDown(screen.getByRole("button", { name: `Actions for ${theme}` }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: action }));
};

it("puts a theme in place of the deck's look, keeping the deck's own footer", () => {
  const { applied } = open({ background: "#000000", footer: "Board only" });
  fireEvent.click(screen.getByRole("button", { name: /^Acme/u }));
  expect(applied).toHaveBeenCalledWith({ accent: "#112233", footer: "Board only" }, "acme");
});

it("makes a theme the one new decks start with, and forgets it when the theme goes", async () => {
  const { changed } = open({});
  await choose("Acme", "Use for new decks");
  expect(changed[0]?.defaultTheme).toBe("acme");
  cleanup();
  const next = open({}, { ...LIBRARY, defaultTheme: "acme" });
  expect(screen.getByText("New decks start with this")).toBeDefined();
  await choose("Acme", "Delete theme");
  expect(next.changed[0]).toEqual({ version: 1, themes: [], layouts: [] });
});

it("adds a logo to the deck and a font to the company's, by what each file is", async () => {
  const { applied, addFont } = open({});
  const logo = new File(["x"], "logo.png", { type: "image/png" });
  fireEvent.change(screen.getByLabelText("Choose a logo"), { target: { files: [logo] } });
  await waitFor(() => {
    expect(applied).toHaveBeenCalledWith({
      logo: { asset: "brand-1", corner: "top_right", size: "medium" },
    });
  });
  const font = new File(["x"], "AcmeSans-Bold.woff2");
  fireEvent.change(screen.getByLabelText("Choose a font file"), { target: { files: [font] } });
  await waitFor(() => {
    expect(addFont).toHaveBeenCalledTimes(1);
  });
  expect(addFont.mock.calls[0]?.[0].dataUrl).toStartWith("data:font/woff2;base64,");
});

it("takes a color typed as its code, and leaves it alone when it isn't one", () => {
  const { applied } = open({});
  const code = screen.getByLabelText("Accent code");
  fireEvent.change(code, { target: { value: "1B4DFF" } });
  fireEvent.blur(code);
  expect(applied).toHaveBeenCalledWith({ accent: "#1b4dff" });
  fireEvent.change(code, { target: { value: "blue" } });
  fireEvent.blur(code);
  expect(applied).toHaveBeenCalledTimes(1);
});

const words = (content: string): SlideElement => ({
  id: "say",
  kind: "text",
  at: { x: 0, y: 0, w: 400, h: 80 },
  content,
});
const LAYERED: WorkspaceSlideLibrary = {
  version: 1,
  themes: [
    {
      id: "acme",
      name: "Acme",
      theme: {},
      layouts: [
        {
          id: "cover",
          label: "Cover",
          description: "",
          overrides: "title",
          elements: [words("A")],
        },
      ],
    },
    { id: "print", name: "Print", theme: {} },
  ],
  layouts: [{ id: "old", label: "Old one", description: "", elements: [words("B")] }],
};

it("marks the theme the deck records, and keeps its layouts when its look is saved again", async () => {
  const { changed, used } = open({ accent: "#445566" }, LAYERED, { themeId: "acme" });
  expect(screen.getByRole("button", { name: /^Acme/u }).getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByRole("button", { name: /^Print/u }).getAttribute("aria-pressed")).toBe(
    "false",
  );
  expect(screen.getByText("1 layout")).toBeDefined();
  fireEvent.change(screen.getByPlaceholderText("Save as company theme..."), {
    target: { value: "Acme" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => {
    expect(used).toHaveBeenCalledWith("acme");
  });
  expect(changed[0]?.themes.find(({ id }) => id === "acme")).toMatchObject({
    theme: { accent: "#445566" },
    layouts: [{ id: "cover" }],
  });
});

it("sets the footer's size and color, and goes back to Dipper's", () => {
  const { applied } = open({ footerColor: "#123456", footerSize: 20 });
  const size = screen.getByLabelText("Footer size");
  for (const [typed, footerSize] of [
    ["24", 24],
    ["900", undefined],
  ] as const) {
    applied.mockClear();
    fireEvent.change(size, { target: { value: typed } });
    fireEvent.blur(size);
    expect(applied.mock.calls.map(([theme]) => theme.footerSize)).toEqual(
      footerSize === undefined ? [] : [footerSize],
    );
  }
  fireEvent.change(size, { target: { value: "" } });
  fireEvent.blur(size);
  expect(applied).toHaveBeenLastCalledWith({ footerColor: "#123456" });
  fireEvent.click(screen.getByRole("button", { name: "Use the quiet text color" }));
  expect(applied).toHaveBeenLastCalledWith({ footerSize: 20 });
});

it("saves several slides to the deck's theme in one change, with each picture copied once", async () => {
  const photo: SlideElement = {
    id: "photo",
    kind: "image",
    asset: "img-1",
    alt: "",
    at: { x: 0, y: 0, w: 100, h: 100 },
  };
  const slides: Slide[] = [
    { id: "s1", title: "Results", elements: [words("1"), photo] },
    { id: "s2", title: "Results", elements: [photo] },
    { id: "s3", elements: [words("3")] },
  ];
  const images = new Map([
    ["img-1", { id: "img-1", name: "p.png", dataUrl: "data:image/png;base64,AA" }],
  ]);
  const { changed, add } = open({}, LAYERED, { slides, images, themeId: "acme", tab: "layouts" });
  const form = within(screen.getByRole("region", { name: "Save slides as layouts" }));
  // It starts with the slide the person is on, named as the slide is.
  expect(form.getByLabelText<HTMLInputElement>("Name for slide 1").value).toBe("Results");
  expect(form.queryByLabelText("Name for slide 2")).toBeNull();
  fireEvent.click(form.getByLabelText("All slides"));
  fireEvent.change(form.getByLabelText("Name for slide 3"), { target: { value: "Plan" } });
  fireEvent.click(form.getByRole("button", { name: "Save layouts" }));
  await form.findByText("Saved 3 layouts to Acme.");
  expect(changed).toHaveLength(1);
  const acme = changed[0]?.themes.find(({ id }) => id === "acme");
  expect(acme?.layouts?.map(({ id, label }) => [id, label])).toEqual([
    ["cover", "Cover"],
    ["results", "Results"],
    ["results_2", "Results"],
    ["plan", "Plan"],
  ]);
  expect(JSON.stringify(acme)).not.toContain("img-1");
  expect(add).toHaveBeenCalledTimes(1);
  expect(changed[0]?.layouts).toEqual(LAYERED.layouts);
});

it("lists layouts under whose they are, adds one, and moves a shared one into a theme", async () => {
  const { changed, added } = open({}, LAYERED, { themeId: "acme", tab: "layouts" });
  expect(
    screen.getAllByRole("region").map((each) => within(each).getByRole("heading").textContent),
  ).toEqual(["Acme", "Company layouts", "Dipper layouts"]);
  expect(screen.queryByRole("button", { name: "Add Title slide" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Add Old one" }));
  expect(added.mock.calls[0]?.[0]).toMatchObject({ id: "old", from: "company" });
  await choose("Old one", "Move to Print");
  expect(changed[0]?.layouts).toEqual([]);
  expect(changed[0]?.themes[1]?.layouts).toMatchObject([{ id: "old" }]);
  await choose("Cover", "Delete layout");
  expect(changed[1]?.themes[0]?.layouts).toEqual([]);
});
