// A deck's pictures, read from Dipper's database by the ids its slides name.
import type { SlideImage, Slides } from "@dipper/core/browser";
import { useEffect, useMemo, useRef, useState } from "react";

/** Each picture read so far, by id. One the deck no longer keeps is there as undefined. */
export type SlideImages = ReadonlyMap<string, SlideImage | undefined>;

export type ReadSlideImage = (app: string, id: string) => Promise<SlideImage>;

const imageIds = (deck: Slides): string[] => [
  ...new Set(
    deck.slides.flatMap(({ elements }) =>
      elements.flatMap((each) => (each.kind === "image" ? (each.asset ?? []) : [])),
    ),
  ),
];

/** The deck's pictures, each read once, and whether all of them have been. */
export function useSlideImages(
  app: string,
  deck: Slides,
  read: ReadSlideImage | undefined,
): { readonly images: SlideImages; readonly ready: boolean } {
  const [images, setImages] = useState<SlideImages>(new Map());
  const asked = useRef(new Set<string>());
  const ids = useMemo(() => imageIds(deck), [deck]);
  useEffect(() => {
    for (const id of read === undefined ? [] : ids) {
      if (asked.current.has(id)) {
        continue;
      }
      asked.current.add(id);
      const keep = (image: SlideImage | undefined): void => {
        setImages((before) => new Map(before).set(id, image));
      };
      read?.(app, id).then(keep, () => {
        keep(undefined);
      });
    }
  }, [app, ids, read]);
  return { images, ready: ids.every((id) => images.has(id)) };
}
