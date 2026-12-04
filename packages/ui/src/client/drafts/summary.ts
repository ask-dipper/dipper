// How much a draft holds, in the words an app's and a hub's draft banners share
// (concept/edit-lifecycle.md#app-drafts).
import { counted } from "../data/format.ts";
import { sinceText } from "../data/when.ts";

interface Drafted {
  readonly changes: readonly { readonly by: string }[];
  readonly updatedAt: string;
}

/** How many changes the draft holds, and when and by whom the last was made, with no full stop. */
export function draftSummary(view: Drafted, timezone: string): string {
  const last = view.changes.at(-1);
  const changes = counted(view.changes.length, "change");
  if (last === undefined) {
    return changes;
  }
  return `${changes}, the last ${sinceText(view.updatedAt, new Date(), timezone)} by ${last.by}`;
}
