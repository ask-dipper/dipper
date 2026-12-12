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

/** cmdk indexes the lowercased query using the original length. Expand İ to its two code
 * points up front so lowercasing can't change that length and skip its stopping point. */
export function nameScore(title: string, query: string, keywords: string[]): number {
  if (!query.includes("İ")) {
    return defaultFilter(title, query, keywords);
  }
  const expand = (text: string) => text.replaceAll("İ", "I\u0307");
  return defaultFilter(expand(title), expand(query), keywords.map(expand));
}

/**
 * cmdk can skip and transpose letters but a letter must occur somewhere in the title or aliases.
 * If one is absent, only dropping that letter can help. With two absent, no single edit can help.
 * Leave punctuation, spacing, and Unicode case folding to the scorer.
 */
function corrections(query: string, title: string, aliases: readonly string[]): string[] {
  const without = (at: number) => query.slice(0, at) + query.slice(at + 1);
  if (/^[ -~]+$/.test(query)) {
    const source = [title, ...aliases].join(" ").toLowerCase();
    let missing: number | undefined;
    const typed = query.toLowerCase();
    for (let i = 0; i < typed.length; i += 1) {
      const letter = typed.charAt(i);
      if (/[a-z0-9]/.test(letter) && !source.includes(letter)) {
        if (missing !== undefined) {
          return [];
        }
        missing = i;
      }
    }
    if (missing !== undefined) {
      return [without(missing)];
    }
  }
  return Array.from(query, (_, index) => without(index));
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
  const exact = nameScore(title, typed, keywords);
  if (exact > 0 || typed.length < TYPO_MIN_LENGTH) {
    return exact;
  }
  let best = 0;
  for (const shorter of corrections(typed, title, aliases)) {
    best = Math.max(best, nameScore(title, shorter, keywords));
  }
  return best < TYPO_FLOOR ? 0 : best * TYPO_WEIGHT;
}
