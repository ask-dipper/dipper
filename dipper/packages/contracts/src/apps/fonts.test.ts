import { describe, expect, it } from "bun:test";
import { Value } from "typebox/value";
import {
  CustomFont,
  customFontsFrom,
  fontNameFromUrl,
  isSystemFont,
  primaryFontFamily,
} from "./fonts.ts";

describe("CustomFont contract and helpers", () => {
  it("accepts Google Font names, weight/axis specs, and CSS2 URLs", () => {
    expect(Value.Check(CustomFont, "Playfair Display")).toBe(true);
    expect(Value.Check(CustomFont, "Inter:wght@400;600;700")).toBe(true);
    expect(Value.Check(CustomFont, "Space Grotesk:ital,wght@0,400;1,700")).toBe(true);
    expect(
      Value.Check(
        CustomFont,
        "https://fonts.googleapis.com/css2?family=Inter:wght@400;700&display=swap",
      ),
    ).toBe(true);
    expect(Value.Check(CustomFont, "https://cdn.example.com/fonts/BrandSans.woff2")).toBe(true);
  });

  it("rejects unsafe characters in CustomFont", () => {
    expect(Value.Check(CustomFont, "Inter { color: red }")).toBe(false);
    expect(Value.Check(CustomFont, "Inter\n@import url(x)")).toBe(false);
    expect(Value.Check(CustomFont, "<style>x</style>")).toBe(false);
    expect(Value.Check(CustomFont, "Inter'")).toBe(false);
  });

  it("extracts primary font family from stacks, axis specs, and direct URLs", () => {
    expect(primaryFontFamily("Playfair Display")).toBe("Playfair Display");
    expect(primaryFontFamily("Space Grotesk:wght@400;500;700")).toBe("Space Grotesk");
    expect(primaryFontFamily("'Playfair Display', Georgia, serif")).toBe("Playfair Display");
    expect(primaryFontFamily("https://cdn.example.com/BrandSans.woff2")).toBe("BrandSans");
    expect(fontNameFromUrl("https://cdn.example.com/my-font_v2.otf")).toBe("my-font_v2");
  });

  it("names the family a Google stylesheet URL loads, not its file", () => {
    const url =
      "https://fonts.googleapis.com/css2?family=Playfair+Display:wght@400;700&display=swap";
    expect(primaryFontFamily(url)).toBe("Playfair Display");
  });

  it("identifies system fonts and normalizes customFontsFrom", () => {
    expect(isSystemFont("Helvetica Neue")).toBe(true);
    expect(isSystemFont("'Georgia', serif")).toBe(true);
    expect(isSystemFont("Playfair Display")).toBe(false);
    expect(
      customFontsFrom([
        "Helvetica Neue",
        "'Playfair Display', Georgia, serif",
        "Playfair Display",
        "Space Grotesk:wght@400;700",
        undefined,
      ]),
    ).toEqual(["Playfair Display", "Space Grotesk:wght@400;700"]);
  });
});
