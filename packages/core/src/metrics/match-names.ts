// Which metrics, dimensions, and terms a question names by title or alias, and which of its words
// name more than one, so the agent asks instead of guessing (concept/metrics.md#what-uses-them).

import pluralize from "pluralize";

/** A metric, dimension, or term, with the names a question can call it by. */
export interface Named {
  /** A member's name, such as orders.net_revenue, or a term's id. */
  readonly name: string;
  readonly kind: "measure" | "dimension" | "segment" | "term";
  readonly title: string;
  readonly aliases?: readonly string[] | undefined;
}

/** Words in a question that name more than one metric, dimension, or term. */
export interface Ambiguous {
  readonly words: string;
  readonly names: string[];
}

interface Match {
  readonly start: number;
  readonly end: number;
  readonly entry: Named;
}

/**
 * The entries the text names by title or alias, as whole words, and the words that name more than
 * one. A plural names its singular and the reverse. A name inside a longer one the text also names,
 * such as sales in gross sales, doesn't count.
 */
export function namedIn(
  text: string,
  entries: readonly Named[],
): { exact: Set<string>; ambiguous: Ambiguous[] } {
  const words = wordsOf(text);
  const keys = words.map(keyOf);
  const kept = matchesIn(keys, entries).toSorted((a, b) => a.start - b.start);
  return {
    exact: new Set(kept.map(({ entry }) => entry.name)),
    ambiguous: ambiguities(words, kept),
  };
}

/** A word of a text, with where it starts and ends in it. */
interface Token {
  readonly word: string;
  readonly from: number;
  readonly to: number;
}

/** A text's words in lowercase, each letter in one standard form, with where each one is. */
function tokensOf(text: string): Token[] {
  return [...text.matchAll(/[\p{L}\p{M}\p{N}]+/gu)].map((match) => ({
    word: match[0].normalize("NFKC").toLowerCase(),
    from: match.index,
    to: match.index + match[0].length,
  }));
}

/**
 * A text's words in lowercase, without punctuation. Each letter takes one standard form first, so
 * an é typed as e plus an accent matches an é stored as one character.
 */
function wordsOf(text: string): string[] {
  return tokensOf(text.normalize("NFKC")).map(({ word }) => word);
}

/** A text's words as matching compares them: each in its singular, so stockists is stockist. */
export function keysOf(text: string): string[] {
  return wordsOf(text).map(keyOf);
}

function keyOf(word: string): string {
  return pluralize.singular(word);
}

/**
 * A name's words as one string, so names that differ only in case, punctuation, or a plural are
 * equal.
 */
export function phraseOf(text: string): string {
  return keysOf(text).join(" ");
}

/** Where a run of words starts in a text's words. */
function startsOf(words: readonly string[], run: readonly string[]): number[] {
  if (run.length === 0) {
    return [];
  }
  return words.flatMap((_, start) =>
    run.every((word, i) => words[start + i] === word) ? [start] : [],
  );
}

/** Where the words name each entry by title or alias, without a name inside a longer one. */
function matchesIn(keys: readonly string[], entries: readonly Named[]): Match[] {
  const found = entries.flatMap((entry) =>
    [entry.title, ...(entry.aliases ?? [])]
      .map(keysOf)
      .flatMap((run) =>
        startsOf(keys, run).map((start) => ({ start, end: start + run.length, entry })),
      ),
  );
  return found.filter((match) => !found.some((other) => inside(match, other)));
}

/** Whether a match lies inside a longer one. */
function inside(match: Match, other: Match): boolean {
  return (
    other.start <= match.start &&
    match.end <= other.end &&
    other.end - other.start > match.end - match.start
  );
}

function ambiguities(words: readonly string[], matches: readonly Match[]): Ambiguous[] {
  const byWords = Map.groupBy(matches, ({ start, end }) => words.slice(start, end).join(" "));
  return [...byWords].flatMap(([phrase, group]) =>
    new Set(group.map(({ entry }) => meaningOf(entry))).size > 1
      ? [{ words: phrase, names: [...new Set(group.map(({ entry }) => entry.name))].toSorted() }]
      : [],
  );
}

/**
 * What an entry means. A measure or a term means itself. A dimension means the same thing in
 * every cube that has it (concept/metrics.md#dimensions), so orders.channel and visits.channel
 * are one.
 */
function meaningOf({ name, kind }: Named): string {
  return kind === "dimension"
    ? `dimension ${name.slice(name.indexOf(".") + 1)}`
    : `${kind} ${name}`;
}

/** Words of a text that name a metric, dimension, or term, by where they are in the text. */
export interface NameSpan {
  /** The first character's place in the text, and the place after the last. */
  readonly from: number;
  readonly to: number;
  /** The words as the text has them. */
  readonly words: string;
  /** What the words may mean, one name for each meaning. More than one when they are ambiguous. */
  readonly names: string[];
}

/**
 * Where the text names entries, by namedIn's rule, in the order the text has them. Words that
 * overlap words named before them are left out.
 */
export function spansIn(text: string, entries: readonly Named[]): NameSpan[] {
  const tokens = tokensOf(text);
  const keys = tokens.map(({ word }) => keyOf(word));
  const kept = matchesIn(keys, entries);
  const spans: NameSpan[] = [];
  for (const group of byPlace(kept)) {
    const from = tokens[group.start]?.from ?? 0;
    const to = tokens[group.end - 1]?.to ?? from;
    if (from >= (spans.at(-1)?.to ?? 0)) {
      spans.push({
        from,
        to,
        words: text.slice(from, to),
        names: oneForEachMeaning(group.matches),
      });
    }
  }
  return spans;
}

/** The matches that cover the same words together, in the text's order. */
function byPlace(matches: readonly Match[]): { start: number; end: number; matches: Match[] }[] {
  const places = Map.groupBy(matches, ({ start, end }) => `${String(start)} ${String(end)}`);
  return [...places.values()]
    .flatMap((group) => {
      const [first] = group;
      return first === undefined ? [] : [{ start: first.start, end: first.end, matches: group }];
    })
    .toSorted((a, b) => a.start - b.start);
}

/** One name for each thing the matches mean, in order, so a dimension two cubes have counts once. */
function oneForEachMeaning(matches: readonly Match[]): string[] {
  const byMeaning = Map.groupBy(
    matches.map(({ entry }) => entry).toSorted((a, b) => a.name.localeCompare(b.name)),
    meaningOf,
  );
  return [...byMeaning.values()].flatMap(([entry]) => (entry === undefined ? [] : [entry.name]));
}
