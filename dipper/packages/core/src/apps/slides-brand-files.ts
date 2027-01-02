// The pictures and fonts of the company's slide brand, kept in Dipper's database, since the client
// repo holds text alone. Anyone signed in can read one, as decks they can open may use it.
import { randomUUID } from "node:crypto";
import {
  BRAND_FILE_PREFIX,
  isBrandFile,
  MAX_IMAGE_CHARS,
  SlideBrandFile,
  type WorkspaceSlideLayout,
} from "@dipper/contracts";
import { Value } from "typebox/value";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { keepDeckValue, readDeckValue } from "./slides-store.ts";

/** No app can have this id, so no app's files mix with the company's or go with them. */
const BRAND = "$brand";
const keyOf = (id: string): string => `file:${id}`;

/** How each kind of font file starts. */
const FONT_STARTS: Readonly<Record<string, readonly string[]>> = {
  woff2: ["774f4632"],
  woff: ["774f4646"],
  ttf: ["00010000", "74727565"],
  otf: ["4f54544f"],
};

/** Whether a font's first bytes are those of the kind it says it is. */
function isFont(dataUrl: string): boolean {
  const [, kind = "", start = ""] = /^data:font\/(\w+);base64,(.{8})/u.exec(dataUrl) ?? [];
  const bytes = Buffer.from(start, "base64").subarray(0, 4).toString("hex");
  return FONT_STARTS[kind]?.includes(bytes) === true;
}

/** Keeps a picture or font for every deck and returns its id. */
export async function addBrandFile(
  context: Pick<Context, "customState" | "now">,
  { name, dataUrl }: Omit<SlideBrandFile, "id">,
): Promise<SlideBrandFile> {
  const file = { id: `${BRAND_FILE_PREFIX}${randomUUID()}`, name, dataUrl };
  const font = dataUrl.startsWith("data:font/");
  if (!Value.Check(SlideBrandFile, file) || (font && !isFont(dataUrl))) {
    throw new CommandError(
      "invalid_input",
      dataUrl.length > MAX_IMAGE_CHARS
        ? "This file is over 3 MB. Save a smaller one and try again."
        : "A brand takes PNG, JPEG and SVG pictures, and WOFF2, WOFF, TTF and OTF fonts.",
    );
  }
  await keepDeckValue(context, BRAND, keyOf(file.id), file);
  return file;
}

export async function readBrandFile(
  context: Pick<Context, "customState">,
  id: string,
): Promise<SlideBrandFile | undefined> {
  const file = await readDeckValue(context, BRAND, keyOf(id));
  return Value.Check(SlideBrandFile, file) ? file : undefined;
}

/**
 * Copies each picture of a layout's deck to the brand, so every deck can show it. A picture that
 * several layouts of the deck have is copied once.
 */
export function brandPictures(
  context: Pick<Context, "customState" | "now">,
  read: (app: string, id: string) => Promise<Omit<SlideBrandFile, "id"> | undefined>,
): (app: string, layout: WorkspaceSlideLayout) => Promise<WorkspaceSlideLayout> {
  const kept = new Map<string, string>();
  const keep = async (app: string, asset: string): Promise<string> => {
    const key = `${app} ${asset}`;
    const before = kept.get(key);
    if (before !== undefined) {
      return before;
    }
    const picture = await read(app, asset);
    const id = picture === undefined ? asset : (await addBrandFile(context, picture)).id;
    kept.set(key, id);
    return id;
  };
  return async (app, layout) => {
    const elements = [];
    for (const each of layout.elements) {
      elements.push(
        each.kind !== "image" || each.asset === undefined || isBrandFile(each.asset)
          ? each
          : { ...each, asset: await keep(app, each.asset) },
      );
    }
    return { ...layout, elements };
  };
}
