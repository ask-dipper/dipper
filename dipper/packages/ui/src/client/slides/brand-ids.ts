// Ids for the themes and layouts a company saves.
import { nextSlideItemId } from "./deck-ops.ts";

/** An id made from the name, or a numbered one when the name has nothing an id can hold. */
export function idFromName(
  raw: string,
  prefix: string,
  saved: readonly { readonly id: string }[],
  reserved: readonly string[] = [],
): string {
  const cleaned = raw
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "_")
    .replaceAll(/^_+|_+$/g, "");
  if (cleaned === "") {
    return nextSlideItemId(
      prefix,
      saved.map(({ id }) => id),
    );
  }
  const usable = /^[a-z]/.test(cleaned) && !reserved.includes(cleaned);
  return (usable ? cleaned : `${prefix}${cleaned}`).slice(0, 40);
}
