import { textRank, words } from "../text-rank.ts";

/** Shared by the static site and docs.search. Only pass entries the reader may see. */
export function searchDocs<T extends { name?: string; title: string; text: string }>(
  entries: readonly T[],
  query: string,
): T[] {
  const phrase = query
    .trim()
    .toLowerCase()
    .replace(/[?.!]+$/u, "");
  if (!phrase) {
    return [];
  }
  const terms = words(phrase);
  // Don't let the product name make every article a match. A question
  // about Dipper with no other subject belongs on the introduction.
  const overview = terms.delete("dipper") && terms.size === 0;
  if (terms.has("make")) {
    terms.add("create");
  }
  function score({ name, title, text }: T): number {
    const heading = title.toLowerCase();
    if (heading === phrase || name === phrase || (overview && name === "welcome")) {
      return Infinity;
    }
    const normalized = text.toLowerCase().replace(/\s+/gu, " ");
    const bonus = heading.includes(phrase) ? 4 : Number(normalized.includes(phrase));
    // A guide may include several tasks, each under its own heading.
    const tasks = text.match(/^## .+$/gmu) ?? [];
    return bonus + textRank([title, name, ...tasks].join(" "), text, terms);
  }
  return entries
    .map((entry) => ({ entry, score: score(entry) }))
    .filter((hit) => hit.score > 0)
    .sort((a, b) => b.score - a.score)
    .map(({ entry }) => entry);
}
