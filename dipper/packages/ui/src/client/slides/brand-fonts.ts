// The fonts a deck uses, the company's own among them (concept/slides.md#layouts-presets-and-brand-styling).
import type { SlideBrandFile, SlideFont, Slides } from "@dipper/core/browser";
import { createContext, useEffect, useMemo, useState } from "react";
import { useSlideFonts } from "./use-slide-fonts.ts";

export type ReadBrandFile = (id: string) => Promise<SlideBrandFile>;

/** The names of the company's fonts, which every font menu lists first. */
export const BrandFontNames = createContext<readonly string[]>([]);

/** A library with no fonts of its own. */
export const NO_FONTS: readonly SlideFont[] = [];

/** Every font the deck names, once. */
const fontsOf = ({ theme, slides }: Slides): string[] => [
  ...new Set(
    [
      theme?.titleFont,
      theme?.bodyFont,
      theme?.numberFont,
      ...slides.flatMap(({ elements }) =>
        elements.map((each) => (each.kind === "text" ? each.font : undefined)),
      ),
    ].filter((each) => each !== undefined),
  ),
];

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

/**
 * Loads the fonts the deck uses, the company's own from its files and others from the web, and says
 * whether each has loaded or failed to. Nothing loads until the company's fonts are known, so a
 * font of its own is never looked for on the web.
 */
export function useDeckFonts(
  fonts: readonly SlideFont[] | undefined,
  deck: Slides,
  read: ReadBrandFile | undefined,
): boolean {
  const [settled, setSettled] = useState<ReadonlySet<string>>(new Set());
  const used = fontsOf(deck).join("\n");
  const { files, others } = useMemo(() => {
    const names = fonts === undefined || used === "" ? [] : used.split("\n");
    const own = new Map((fonts ?? NO_FONTS).map((font) => [font.family, font.files]));
    return {
      files: names.flatMap((family) => (own.get(family) ?? []).map((file) => ({ family, file }))),
      others: names.filter((name) => !own.has(name)),
    };
  }, [fonts, used]);
  const othersLoaded = useSlideFonts(others);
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
  const ownLoaded =
    read === undefined || files.every(({ family, file }) => settled.has(`${family}:${file.asset}`));
  return fonts !== undefined && othersLoaded && ownLoaded;
}
