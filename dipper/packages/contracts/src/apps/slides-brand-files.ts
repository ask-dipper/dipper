// The pictures and fonts of a company's slide brand (concept/slides.md#layouts-presets-and-brand-styling),
// kept in Dipper's database under ids the themes, layouts and decks name.
import Type, { type Static } from "typebox";
import { strict } from "../strict.ts";
import { AssetId, MAX_IMAGE_CHARS, SlideImage, type SlideLogo } from "./slides.ts";

/** What sets a company file's id apart from that of a picture one deck keeps. */
export const BRAND_FILE_PREFIX = "brand-";

export const isBrandFile = (id: string): boolean => id.startsWith(BRAND_FILE_PREFIX);

export const SlideFontFile = Type.Object(
  {
    id: AssetId,
    name: SlideImage.properties.name,
    dataUrl: Type.String({
      pattern: "^data:font/(woff2|woff|ttf|otf);base64,[A-Za-z0-9+/=]+$",
      maxLength: MAX_IMAGE_CHARS,
    }),
  },
  strict,
);
export type SlideFontFile = Static<typeof SlideFontFile>;

export const SlideBrandFile = Type.Union([SlideImage, SlideFontFile]);
export type SlideBrandFile = Static<typeof SlideBrandFile>;

/** A company font: its name, as a theme or a text gives it, and the file of each weight. */
export const SlideFont = Type.Object(
  {
    family: Type.String({ minLength: 1, maxLength: 80, pattern: "^[^\"'\\\\,;{}<>]+$" }),
    files: Type.Array(
      Type.Object(
        {
          asset: AssetId,
          weight: Type.Integer({ minimum: 100, maximum: 900 }),
          italic: Type.Optional(Type.Boolean()),
        },
        strict,
      ),
      { minItems: 1, maxItems: 18 },
    ),
  },
  strict,
);
export type SlideFont = Static<typeof SlideFont>;

const WEIGHTS: readonly (readonly [RegExp, number])[] = [
  [/\b(?:extra|ultra) ?light/iu, 200],
  [/\b(?:thin|hairline)/iu, 100],
  [/\blight/iu, 300],
  [/\bmedium/iu, 500],
  [/\b(?:semi|demi) ?bold/iu, 600],
  [/\b(?:extra|ultra) ?bold/iu, 800],
  [/\b(?:black|heavy)/iu, 900],
  [/\bbold/iu, 700],
];

const STYLE =
  /\b(?:(?:(?:extra|ultra) ?)?light|(?:(?:extra|ultra|semi|demi) ?)?bold|thin|hairline|regular|normal|book|medium|black|heavy|italic|oblique| )+\b/giu;

/** What a font file's name says of it, as foundries name them: Acme_Sans-SemiBoldItalic.woff2. */
export function fontNamed(fileName: string): {
  readonly family: string;
  readonly weight: number;
  readonly italic: boolean;
} {
  const words = fileName
    .replace(/\.[a-z0-9]+$/iu, "")
    .replaceAll(/([a-z])(?=[A-Z])/gu, "$1 ")
    .replaceAll(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
  const family = words.replaceAll(STYLE, " ").trim();
  return {
    family: (family === "" ? words : family).slice(0, 80) || "Font",
    weight: WEIGHTS.find(([pattern]) => pattern.test(words))?.[1] ?? 400,
    italic: /(?:italic|oblique)\b/iu.test(words),
  };
}

/** The fonts with one more file, in place of one of the same weight and slant. */
export function withFontFile(
  fonts: readonly SlideFont[],
  { id, name }: Pick<SlideFontFile, "id" | "name">,
): SlideFont[] {
  const { family, weight, italic } = fontNamed(name);
  const file = { asset: id, weight, ...(italic ? { italic } : {}) };
  const now = fonts.find((each) => each.family === family);
  const others = (now?.files ?? []).filter(
    (each) => each.weight !== weight || (each.italic === true) !== italic,
  );
  const font = { family, files: [...others, file] };
  return now === undefined
    ? [...fonts, font]
    : fonts.map((each) => (each.family === family ? font : each));
}

const LOGO_HEIGHT: Readonly<Record<SlideLogo["size"], number>> = {
  small: 28,
  medium: 40,
  large: 60,
};

export const LOGO_MARGIN = { x: 80, y: 24 } as const;

/** How tall a logo is, and the widest it can be. */
export const logoSize = (size: SlideLogo["size"]): { readonly h: number; readonly w: number } => ({
  h: LOGO_HEIGHT[size],
  w: LOGO_HEIGHT[size] * 5,
});
