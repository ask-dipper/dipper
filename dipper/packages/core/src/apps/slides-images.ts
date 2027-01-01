// A slide deck's pictures, kept in Dipper's database under ids the deck's file names
// (concept/slides.md#elements), so the file holds no picture itself.
import { randomUUID } from "node:crypto";
import { Value } from "typebox/value";
import { MAX_IMAGE_CHARS, SlideImage, type Slides } from "@dipper/contracts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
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

/** The picture, or undefined when the deck keeps none with the id. */
export async function readSlideImage(
  context: Pick<Context, "customState">,
  appId: string,
  id: string,
): Promise<SlideImage | undefined> {
  const image = await readDeckValue(context, appId, keyOf(id));
  return Value.Check(SlideImage, image) ? image : undefined;
}

/** Every picture the deck's slides name, by id. One that is gone is left out. */
export async function slideImages(
  context: Pick<Context, "customState">,
  appId: string,
  deck: Slides,
): Promise<Record<string, SlideImage>> {
  const ids = new Set(
    deck.slides.flatMap(({ elements }) =>
      elements.flatMap((each) => (each.kind === "image" ? (each.asset ?? []) : [])),
    ),
  );
  const images = await Promise.all([...ids].map(async (id) => readSlideImage(context, appId, id)));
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
    await keepDeckValue(context, to, keyOf(image.id), image);
  }
}
