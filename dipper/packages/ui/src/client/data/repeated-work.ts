// The words for work a person repeats (concept/routines.md#suggestions), the same in an empty chat
// and on the page What Dipper knows.
import type { Suggestion } from "@dipper/core/browser";
import { counted } from "./format.ts";
import { dayOf } from "./when.ts";

export const repeatedLine = ({ title }: Suggestion): string => `You keep coming back to ${title}`;

/** "5 times since Nov 24". */
export function repeatedTimes({ count, dates }: Suggestion, now: Date, timezone: string): string {
  const [first] = dates.toSorted();
  const times = counted(count, "time");
  return first === undefined ? times : `${times} since ${dayOf(first, now, timezone)}`;
}

/** What the button that takes the offer says. */
export const setUpLabel = ({ kind }: Suggestion): string =>
  kind === "routine" ? "Set up a routine" : "Save it as a skill";

/** What the person asks the chat for when they take the offer. Nothing is set up before they agree. */
export const setUpRequest = ({ kind, title }: Suggestion): string =>
  kind === "routine"
    ? `I keep coming back to ${title}. Look at how I’ve done it, and suggest a routine that does it for me.`
    : `I keep coming back to ${title}. Look at how I’ve done it, and suggest a skill I can reuse.`;
