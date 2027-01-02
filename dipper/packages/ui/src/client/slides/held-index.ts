// Which slide shows as others add, move and delete slides around it.
import { useState } from "react";

/** Where the slide with this id is now. Once it is gone, the one nearest to where it was. */
export function useHeldIndex(slides: readonly { readonly id: string }[], id: string): number {
  const [last, setLast] = useState(0);
  const found = slides.findIndex((slide) => slide.id === id);
  if (found !== -1 && found !== last) {
    setLast(found);
  }
  return Math.max(0, found === -1 ? Math.min(last, slides.length - 1) : found);
}
