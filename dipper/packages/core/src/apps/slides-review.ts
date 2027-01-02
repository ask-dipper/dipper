// What a check of a slide deck finds beside its components (concept/slides.md#visual-checks-before-showing-a-draft):
// the layout rules, with the columns its texts read and the pictures it names looked up.
import {
  checkSlideDeck,
  tokenDatasets,
  type App,
  type SlideCheckIssue,
  type Slides,
} from "@dipper/contracts";
import type { Context } from "../command.ts";
import type { DrawReads } from "./draw-reads.ts";
import { declaredColumns } from "./slides-check.ts";
import { slideImages } from "./slides-images.ts";

/** Each image that names a picture the deck doesn't keep. */
async function missingPictures(
  context: Context,
  appId: string,
  deck: Slides,
): Promise<SlideCheckIssue[]> {
  const named: { slideId: string; elementId: string | undefined; asset: string }[] =
    deck.slides.flatMap((slide) =>
      slide.elements.flatMap((each) =>
        each.kind === "image" && each.asset !== undefined
          ? [{ slideId: slide.id, elementId: each.id, asset: each.asset }]
          : [],
      ),
    );
  const logo = deck.theme?.logo?.asset;
  const [first] = deck.slides;
  if (logo !== undefined && first !== undefined) {
    named.push({ slideId: first.id, elementId: undefined, asset: logo });
  }
  if (named.length === 0) {
    return [];
  }
  const kept = await slideImages(context, appId, deck);
  return named.flatMap(({ slideId, elementId, asset }) =>
    Object.hasOwn(kept, asset)
      ? []
      : {
          slideId,
          ...(elementId === undefined ? {} : { elementId }),
          severity: "error" as const,
          code: "missing_image" as const,
          message: `${elementId === undefined ? "The theme's logo" : `Image "${elementId}"`} names picture ${asset}, which the deck doesn't have. Add one with app.slides.images.fetch.`,
        },
  );
}

/** What is wrong with the deck's slides, once its texts' numbers and its pictures are read. */
export async function deckIssues(
  context: Context,
  app: App,
  deck: Slides,
  load: DrawReads["load"],
): Promise<SlideCheckIssue[]> {
  const declared = declaredColumns(app);
  const unsure = tokenDatasets(deck).filter((name) => declared(name) === null);
  const [pictures, ...loads] = await Promise.all([
    missingPictures(context, app.id, deck),
    ...unsure.map(async (name) => [name, await load(name)] as const),
  ]);
  const columns = new Map(
    loads.map(([name, loaded]) => [
      name,
      "problem" in loaded ? null : loaded.result.columns.map((column) => column.name),
    ]),
  );
  return [...checkSlideDeck(deck, (name) => columns.get(name) ?? declared(name)), ...pictures];
}
