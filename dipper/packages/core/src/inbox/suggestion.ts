// A private suggestion's item in the Inbox. The item itself holds no names, days or commands:
// those are read from the discovery store and checked again each time it is shown, so losing
// access, opting out or forgetting leaves nothing behind here.
import { createHash } from "node:crypto";
import type { StoredSuggestion } from "../discovery/store.ts";
import type { InboxStore } from "./store.ts";

/** It is in the page's address, so it says neither whose it is nor what it is about. */
export function suggestionThread(person: string, patternKey: string): string {
  const hash = createHash("sha256").update(`${person}|${patternKey}`).digest("hex");
  return `suggestion-${hash.slice(0, 32)}`;
}

export const SUGGESTION_SUBJECT = "A suggestion for you";
/** What the stored item says, for as long as its details can't be checked. */
const SUGGESTION_KEPT = "Open this to see it.";
export const SUGGESTION_GONE = "This suggestion is no longer available.";

interface Reader {
  /** Their permanent ID. */
  readonly person: string;
  readonly email: string;
}

/**
 * Sends the item, or brings one already sent to the version of what it proposes, leaving its read
 * and Done state alone. Resolves with whether it is new.
 */
export async function deliverSuggestion(
  inbox: InboxStore,
  { person, email }: Reader,
  { patternKey, version }: Pick<StoredSuggestion, "patternKey" | "version">,
  at: string,
): Promise<boolean> {
  const id = suggestionThread(person, patternKey);
  const sent = await inbox.get(email, id);
  for (let next = (sent?.version ?? 0) + 1; next <= version; next++) {
    const saved = await inbox.save(
      {
        ...{ id, source: "suggestion", subject: SUGGESTION_SUBJECT, starter: email },
        ...{ updatedAt: sent?.updatedAt ?? at, version: next },
        messages: [{ id, at: sent?.updatedAt ?? at, author: "Dipper", text: SUGGESTION_KEPT }],
      },
      sent === undefined ? undefined : { preserve: true },
    );
    if (!saved) {
      return false;
    }
  }
  return sent === undefined;
}
