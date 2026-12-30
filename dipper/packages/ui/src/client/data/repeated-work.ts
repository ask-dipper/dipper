// The words for work a person repeats in their private Inbox (concept/routines.md#suggestions).
import type { Suggestion } from "@dipper/core/browser";
import { counted } from "./format.ts";
import { dayOf } from "./when.ts";

/** "5 times since Nov 24". */
export function repeatedTimes(
  { count, dates }: Pick<Suggestion, "count" | "dates">,
  now: Date,
  timezone: string,
): string {
  const [first] = dates.toSorted();
  const times = counted(count, "time");
  return first === undefined ? times : `${times} since ${dayOf(first, now, timezone)}`;
}

/** What the button that takes the offer says. */
export const setUpLabel = ({ kind }: Pick<Suggestion, "kind">): string =>
  kind === "routine" ? "Set up a routine" : "Save it as a skill";

/** What the person asks the chat for when they take the offer. Nothing is set up before they agree. */
export const setUpRequest = ({ kind, title }: Pick<Suggestion, "kind" | "title">): string =>
  kind === "routine"
    ? `I keep coming back to ${title}. Look at how I’ve done it, and suggest a routine that does it for me.`
    : `I keep coming back to ${title}. Look at how I’ve done it, and suggest a skill I can reuse.`;
