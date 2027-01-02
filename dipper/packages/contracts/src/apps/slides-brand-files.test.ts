import { expect, it } from "bun:test";
import { fontNamed, withFontFile } from "./slides-brand-files.ts";
import { libraryProblems, startingTheme, validateWorkspaceTheme } from "./slides-brand.ts";

it.each([
  ["AcmeSans-Regular.woff2", "Acme Sans", 400, false],
  ["Acme_Sans-SemiBoldItalic.ttf", "Acme Sans", 600, true],
  ["Acme Sans ExtraLight.otf", "Acme Sans", 200, false],
  ["Inter-Black.woff", "Inter", 900, false],
  ["Highlight.woff2", "Highlight", 400, false],
  ["Bold.ttf", "Bold", 700, false],
])("reads the family, weight and slant from %s", (file, family, weight, italic) => {
  expect(fontNamed(file)).toEqual({ family, weight, italic });
});

it("keeps one file of each weight and slant in a family", () => {
  const files = ["AcmeSans-Regular.woff2", "AcmeSans-Bold.woff2", "AcmeSans-Regular.ttf"];
  const fonts = files.reduce(
    (now, name, index) => withFontFile(now, { id: `brand-${String(index)}`, name }),
    withFontFile([], { id: "brand-x", name: "Other.ttf" }),
  );
  expect(fonts.map(({ family, files: kept }) => [family, kept.map(({ asset }) => asset)])).toEqual([
    ["Other", ["brand-x"]],
    ["Acme Sans", ["brand-1", "brand-2"]],
  ]);
});

it("starts new decks with the default theme, and refuses one that isn't there", () => {
  const theme = { accent: "#123456" };
  const library = {
    version: 1 as const,
    themes: [{ id: "acme", name: "Acme", theme }],
    layouts: [],
  };
  expect(startingTheme(library)).toEqual({ showSlideNumbers: true });
  expect(startingTheme({ ...library, defaultTheme: "acme" })).toEqual(theme);
  expect(libraryProblems({ ...library, defaultTheme: "gone" })).toHaveLength(1);
});

it("refuses a logo only one deck keeps, and chart colors too faint to see", () => {
  const logo = { asset: "img-1", corner: "top_left" as const, size: "small" as const };
  const themes = [{ id: "acme", name: "Acme", theme: { logo } }];
  expect(libraryProblems({ version: 1, themes, layouts: [] })[0]).toContain("only one deck keeps");
  expect(validateWorkspaceTheme({ series: ["#123456", "#eeeeee"] })).toHaveLength(1);
});
