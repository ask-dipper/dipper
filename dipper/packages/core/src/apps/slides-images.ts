// A slide deck's pictures, kept in Dipper's database under ids the deck's file names
// (concept/slides.md#elements), so the file holds no picture itself.
import { randomUUID } from "node:crypto";
import { Value } from "typebox/value";
import {
  deckPictures,
  isBrandFile,
  MAX_IMAGE_CHARS,
  SlideImage,
  type Slides,
} from "@dipper/contracts";
import type { Context } from "../command.ts";
import { CommandError, required } from "../errors.ts";
import { readBrandFile } from "./slides-brand-files.ts";
import { keepDeckValue, readDeckValue } from "./slides-store.ts";

const keyOf = (id: string): string => `image:${id}`;

/** Keeps a picture for the deck and returns it under its new id. */
export async function addSlideImage(
  context: Pick<Context, "customState" | "now">,
  appId: string,
  { name, dataUrl }: Omit<SlideImage, "id">,
): Promise<SlideImage> {
  const image = { id: `img-${randomUUID()}`, name, dataUrl };
  if (!Value.Check(SlideImage, image)) {
    throw new CommandError(
      "invalid_input",
      dataUrl.length > MAX_IMAGE_CHARS
        ? "This picture is over 3 MB. Save a smaller one and try again."
        : "A slide takes a PNG, JPEG or SVG picture.",
    );
  }
  await keepDeckValue(context, appId, keyOf(image.id), image);
  return image;
}

/** As many bytes as fit in a data URL of MAX_IMAGE_CHARS, which holds 3 in every 4 characters. */
const MAX_IMAGE_BYTES = Math.floor(
  ((MAX_IMAGE_CHARS - "data:image/svg+xml;base64,".length) * 3) / 4,
);
const SVG =
  /^\uFEFF?\s*(?:<\?xml[^>]*>\s*)?(?:<!--.*?-->\s*)*(?:<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/su;

/** The picture's type by its own bytes, since a host can name any. */
function typeOf(bytes: Buffer): "png" | "jpeg" | "svg+xml" | undefined {
  if (bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) {
    return "png";
  }
  if (bytes.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex"))) {
    return "jpeg";
  }
  return SVG.test(bytes.toString("utf8")) ? "svg+xml" : undefined;
}

/**
 * Copies a picture from the web into the deck. The browser that draws screenshots and files loads
 * nothing from outside hosts (render.ts), so a picture the deck only links to is blank there.
 */
export async function fetchSlideImage(
  context: Pick<Context, "customState" | "now" | "web" | "signal">,
  appId: string,
  url: string,
): Promise<SlideImage> {
  const web = required(context.web, "Getting pictures from the web isn't set up here.", "upstream");
  const bytes = await web.picture(url, MAX_IMAGE_BYTES, context.signal);
  const type = typeOf(bytes);
  if (type === undefined) {
    throw new CommandError(
      "invalid_input",
      `${url} isn't a PNG, JPEG or SVG picture, the kinds a slide takes.`,
    );
  }
  const { pathname, host } = new URL(url);
  const file = pathname.slice(pathname.lastIndexOf("/") + 1);
  return addSlideImage(context, appId, {
    name: (file === "" ? host : file).slice(0, 160),
    dataUrl: `data:image/${type};base64,${bytes.toString("base64")}`,
  });
}

/** The deck's picture or the company's, or undefined when neither has one with the id. */
export async function readSlideImage(
  context: Pick<Context, "customState">,
  appId: string,
  id: string,
): Promise<SlideImage | undefined> {
  const image = isBrandFile(id)
    ? await readBrandFile(context, id)
    : await readDeckValue(context, appId, keyOf(id));
  return Value.Check(SlideImage, image) ? image : undefined;
}

/** Every picture the deck names, its logo among them, by id. One that is gone is left out. */
export async function slideImages(
  context: Pick<Context, "customState">,
  appId: string,
  deck: Slides,
): Promise<Record<string, SlideImage>> {
  const images = await Promise.all(
    deckPictures(deck).map(async (id) => readSlideImage(context, appId, id)),
  );
  return Object.fromEntries(images.flatMap((image) => (image ? [[image.id, image]] : [])));
}

/** Gives a copied deck its own copy of each picture, under the same ids. */
export async function copySlideImages(
  context: Pick<Context, "customState" | "now">,
  from: string,
  to: string,
  deck: Slides,
): Promise<void> {
  for (const image of Object.values(await slideImages(context, from, deck))) {
    if (!isBrandFile(image.id)) {
      await keepDeckValue(context, to, keyOf(image.id), image);
    }
  }
}
