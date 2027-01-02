// Where a deck's fonts come from: the company's own files, and the web for the rest.
import { expect, it, vi } from "bun:test";
import { renderHook, waitFor } from "@testing-library/react";
import type { SlideFont, Slides } from "@dipper/core/browser";
import { useDeckFonts, type ReadBrandFile } from "./brand-fonts.ts";

const DECK: Slides = {
  aspectRatio: "16:9",
  theme: { titleFont: "Acme Serif", bodyFont: "Fraunces" },
  slides: [{ id: "s1", layout: "blank", elements: [] }],
};
const FONTS: SlideFont[] = [
  { family: "Acme Serif", files: [{ asset: "brand-serif", weight: 400 }] },
];
const NOT_READ: { fonts: SlideFont[] | undefined } = { fonts: undefined };
const asked = (): string[] =>
  [...document.head.querySelectorAll<HTMLLinkElement>("link[data-dipper-fonts]")].map(
    (link) => link.dataset["dipperFonts"] ?? "",
  );

it("reads the company's fonts from its files, and looks on the web for the others alone", async () => {
  const read = vi.fn<ReadBrandFile>(async () => Promise.reject(new Error("No file.")));
  const { result, rerender } = renderHook(
    ({ fonts }: { fonts: SlideFont[] | undefined }) => useDeckFonts(fonts, DECK, read),
    { initialProps: NOT_READ },
  );
  // Until the company's fonts are known, neither is looked for.
  expect(asked()).toEqual([]);
  expect(result.current).toBe(false);

  rerender({ fonts: FONTS });
  expect(asked()).toEqual(["Fraunces"]);
  expect(read.mock.calls.map(([id]) => id)).toEqual(["brand-serif"]);
  document.head.querySelector("link[data-dipper-fonts]")?.dispatchEvent(new Event("load"));
  await waitFor(() => {
    expect(result.current).toBe(true);
  });
});
