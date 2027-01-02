// The company's own fonts, loaded for the decks that use them (concept/slides.md#layouts-presets-and-brand-styling).
import type { SlideBrandFile, SlideFont, Slides } from "@dipper/core/browser";
import { createContext, useEffect, useMemo, useState } from "react";

export type ReadBrandFile = (id: string) => Promise<SlideBrandFile>;

/** The names of the company's fonts, which every font menu lists first. */
export const BrandFontNames = createContext<readonly string[]>([]);

/** Every font the deck names. */
const fontsOf = ({ theme, slides }: Slides): Set<string | undefined> =>
  new Set([
    theme?.titleFont,
    theme?.bodyFont,
    ...slides.flatMap(({ elements }) =>
      elements.map((each) => (each.kind === "text" ? each.font : undefined)),
    ),
  ]);

/** Each font file asked for since the page opened, so none loads twice. */
const asked = new Map<string, Promise<void>>();

async function load(
  family: string,
  { asset, weight, italic }: SlideFont["files"][number],
  read: ReadBrandFile,
): Promise<void> {
  const { dataUrl } = await read(asset);
  const face = new FontFace(family, `url("${dataUrl}")`, {
    weight: String(weight),
    style: italic === true ? "italic" : "normal",
  });
  document.fonts.add(await face.load());
}

/** Loads the company fonts the deck uses, and says whether each has loaded or failed to. */
export function useBrandFonts(
  fonts: readonly SlideFont[] | undefined,
  deck: Slides,
  read: ReadBrandFile | undefined,
): boolean {
  const [settled, setSettled] = useState<ReadonlySet<string>>(new Set());
  const files = useMemo(() => {
    const used = fontsOf(deck);
    return (fonts ?? [])
      .filter(({ family }) => used.has(family))
      .flatMap((font) => font.files.map((file) => ({ family: font.family, file })));
  }, [fonts, deck]);
  useEffect(() => {
    for (const { family, file } of read === undefined ? [] : files) {
      const key = `${family}:${file.asset}`;
      // A font that can't be read leaves its texts in the browser's own.
      const loading =
        asked.get(key) ??
        (read === undefined ? undefined : load(family, file, read).catch(() => undefined));
      if (loading !== undefined) {
        asked.set(key, loading);
        void loading.then(() => {
          setSettled((now) => (now.has(key) ? now : new Set([...now, key])));
        });
      }
    }
  }, [files, read]);
  return (
    read === undefined || files.every(({ family, file }) => settled.has(`${family}:${file.asset}`))
  );
}
