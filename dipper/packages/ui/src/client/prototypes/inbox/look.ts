// The three open questions about Split, each a switch in the strip at the top. The stories start
// from three combinations, and any mix works.

export interface SplitLook {
  /** How the messages are listed: in sections, in shorter sections, or in one list with filters. */
  readonly list: "sections" | "compact" | "filters";
  /** Where a request is answered: in its message, above the reply box, or in a side panel. */
  readonly answer: "message" | "dock" | "side";
  /** How a message reads: as chat bubbles, or as a page of text. */
  readonly reading: "bubbles" | "page";
}

/** The first round's Split. */
export const FIRST_LOOK = { answer: "message", reading: "bubbles" } as const;
