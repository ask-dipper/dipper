// The pictures and fonts a person adds to the company's slide brand.
import type { SlideBrandFile } from "@dipper/core/browser";
import { base64Of } from "../chat/shrink-image.ts";

export type NewBrandFile = Pick<SlideBrandFile, "name" | "dataUrl">;
export type AddBrandFile = (file: NewBrandFile) => Promise<SlideBrandFile>;

/** Adds a font to the company's, which only admins can. */
export type AddBrandFont = (file: NewBrandFile) => Promise<void>;

export const LOGO_FILES = "image/png,image/jpeg,image/svg+xml";
export const FONT_FILES = ".woff2,.woff,.ttf,.otf";

/** What the server keeps of a file. A font's kind is its ending, as browsers disagree on its type. */
export async function brandFileOf(file: File): Promise<NewBrandFile> {
  const ending = file.name.slice(file.name.lastIndexOf(".") + 1).toLowerCase();
  const type = FONT_FILES.split(",").includes(`.${ending}`) ? `font/${ending}` : file.type;
  return {
    name: file.name.slice(-160),
    dataUrl: `data:${type};base64,${await base64Of(file)}`,
  };
}
