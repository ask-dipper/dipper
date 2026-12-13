import { bookmarks } from "./links.ts";
import { requestListings } from "./requests.ts";
import type { Context } from "../command.ts";
import { personOf } from "../commands/person.ts";
import { CommandError } from "../errors.ts";
import type { Listing } from "./schema.ts";
import { supplies } from "./supplies.ts";
import { noteTemplates } from "./note-templates.ts";
import { withCollections } from "./collections.ts";

/** Fetch from the owning domain again for every detail read, save and list. A bookmark is
 * never proof of access and never holds a copy of the title or contents. */
export async function catalogue(ctx: Context): Promise<Listing[]> {
  const supply = await supplies(ctx);
  const items = [
    ...withCollections(ctx, supply),
    ...noteTemplates(),
    ...requestListings(ctx, supply.requests),
  ];
  const saved = new Set(bookmarks.find(ctx, personOf(ctx)));
  return items.map((item) => {
    const library = [...item.library];
    const marked = saved.has(item.id);
    if (marked) {
      library.push("Saved for later");
    }
    if (library.length > 0) {
      library.unshift("All in library");
    }
    return { ...item, library, saved: marked };
  });
}

export async function detail(ctx: Context, id: string): Promise<Listing> {
  const item = (await catalogue(ctx)).find((entry) => entry.id === id);
  if (item === undefined) {
    throw new CommandError("not_found", "This Discover item is unavailable.");
  }
  return item;
}
