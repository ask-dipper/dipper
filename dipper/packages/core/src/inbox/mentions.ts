import { messageParts } from "./links.ts";
import type { InboxPeople } from "./content.ts";

/** Keep a dotted name together even if it is not a valid handle. Never invite a shorter match or treat an email address as a mention. */
export const HANDLES =
  /(?<![\p{L}\p{N}_.+@-])(@[a-z0-9_-]+(?:[.+][a-z0-9_-]+)*)(?![\p{L}\p{N}_@-]|[.+][\p{L}\p{N}_-])/giu;

export function mentions(text: string): string[] {
  const words = messageParts(text).flatMap((part) =>
    part.address === true
      ? []
      : Array.from(part.text.matchAll(HANDLES), ([word]) => word.toLowerCase()),
  );
  return [...new Set(words)];
}

export function outsideThread(
  text: string,
  directory: InboxPeople,
  participants: readonly string[],
): InboxPeople["people"] {
  const handles = mentions(text);
  return directory.people.filter(
    ({ email, handle }) => handles.includes(handle) && !participants.includes(email),
  );
}
