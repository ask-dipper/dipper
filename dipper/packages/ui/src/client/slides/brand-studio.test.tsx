// The brand studio (concept/slides.md#layouts-presets-and-brand-styling): a theme replaces the deck's
// look, and the company's default, logo and fonts are kept with the brand.
import type { SlideTheme, WorkspaceSlideLibrary } from "@dipper/core/browser";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "bun:test";
import type { AddBrandFile, AddBrandFont } from "./brand-files.ts";
import type { BrandChange } from "./brand-change.ts";
import { BrandStudioPanel } from "./brand-studio.tsx";

afterEach(cleanup);

const LIBRARY: WorkspaceSlideLibrary = {
  version: 1,
  themes: [{ id: "acme", name: "Acme", theme: { accent: "#112233" } }],
  layouts: [],
};

function open(theme: SlideTheme, library = LIBRARY) {
  const applied = vi.fn<(theme: SlideTheme) => void>();
  const changed: WorkspaceSlideLibrary[] = [];
  const add = vi.fn<AddBrandFile>(async (file) => Promise.resolve({ ...file, id: "brand-1" }));
  const addFont = vi.fn<AddBrandFont>(async () => Promise.resolve());
  render(
    <BrandStudioPanel
      library={library}
      activeTheme={theme}
      activeSlide={undefined}
      images={new Map()}
      onApplyTheme={applied}
      onChangeLibrary={(change: BrandChange) => {
        changed.push(change(library));
      }}
      onAddFile={add}
      onAddFont={addFont}
      onAddSlideFromLayout={() => undefined}
      onClose={() => undefined}
    />,
  );
  return { applied, changed, addFont };
}

const choose = async (theme: string, action: string) => {
  fireEvent.keyDown(screen.getByRole("button", { name: `Actions for ${theme}` }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: action }));
};

it("puts a theme in place of the deck's look, keeping the deck's own footer", () => {
  const { applied } = open({ background: "#000000", footer: "Board only" });
  fireEvent.click(screen.getByRole("button", { name: /^Acme/u }));
  expect(applied).toHaveBeenCalledWith({ accent: "#112233", footer: "Board only" });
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
