// How well a typed query matches a name (concept/interface.md, "Search"; concept/chat.md,
// "Metric names while typing"). The search box and the chat's metric menu share this scorer, so a
// word finds the same things in both. It is cmdk's fuzzy scorer, which forgives a skipped letter
// or two swapped ones, plus one wrong or extra letter.
import { defaultFilter } from "cmdk";

/** Shorter queries get no typo: one letter off "tax" is a different word. */
const TYPO_MIN_LENGTH = 4;
/** A match that needed a typo forgiven ranks under every match that didn't. */
const TYPO_WEIGHT = 0.5;
/**
 * With a letter left out, the scorer also matches letters scattered across a name, such as
 * "retun" in "contribution margin". Those score far under this, and a real typo over it.
 */
const TYPO_FLOOR = 0.1;

/** The query with one character left out, at each place. */
function withoutOne(query: string): string[] {
  return Array.from(query, (_, index) => query.slice(0, index) + query.slice(index + 1));
}

/**
 * A score from 0 (no match) to 1 (the same words) for a title and its aliases against what the
 * person typed. An empty query matches everything.
 */
export function matchScore(title: string, query: string, aliases: readonly string[] = []): number {
  const typed = query.trim();
  if (typed === "") {
    return 1;
  }
  const keywords = [...aliases];
  const exact = defaultFilter(title, typed, keywords);
  if (exact > 0 || typed.length < TYPO_MIN_LENGTH) {
    return exact;
  }
  const forgiven = withoutOne(typed).map((shorter) => defaultFilter(title, shorter, keywords));
  const best = Math.max(...forgiven);
  return best < TYPO_FLOOR ? 0 : best * TYPO_WEIGHT;
}
