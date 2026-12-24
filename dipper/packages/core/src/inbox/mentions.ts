import type { InboxPeople } from "./content.ts";

/** A handle is a whole word. The @ inside an email address is never a mention. */
export const HANDLES = /(?<![\p{L}\p{N}_.+@-])(@[a-z0-9_-]+)(?![\p{L}\p{N}_-])/giu;

export function mentions(text: string): string[] {
  return Array.from(new Set(Array.from(text.matchAll(HANDLES), ([word]) => word.toLowerCase())));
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
