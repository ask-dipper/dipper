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
  readonly entries: Named[];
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
  if (words.length === 0) {
    return { exact: new Set(), ambiguous: [] };
  }
  const kept = matchesIn(words.map(keyOf), indexNames(entries));
  return {
    exact: new Set(kept.flatMap((match) => match.entries.map(({ name }) => name))),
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
  return [...text.matchAll(WORD)].map((match) => ({
    word: match[0].normalize("NFKC").toLowerCase(),
    from: match.index,
    to: match.index + match[0].length,
  }));
}

const WORD = /[\p{L}\p{M}\p{N}]+/gu;

/**
 * A text's words in lowercase, without punctuation. Each letter takes one standard form first, so
 * an é typed as e plus an accent matches an é stored as one character.
 */
function wordsOf(text: string): string[] {
  return (text.normalize("NFKC").match(WORD) ?? []).map((word) => word.toLowerCase());
}

/** A text's words as matching compares them: each in its singular, so stockists is stockist. */
export function keysOf(text: string): string[] {
  return wordsOf(text).map(keyOf);
}

function keyOf(word: string): string {
  return pluralize.singular(word);
}

/** Read the singular of a repeated word once while processing a catalog. */
export function catalogKeys(): (text: string) => string[] {
  const singulars = new Map<string, string>();
  function singular(word: string): string {
    const found = singulars.get(word);
    if (found !== undefined) {
      return found;
    }
    const key = keyOf(word);
    singulars.set(word, key);
    return key;
  }
  return (text) => wordsOf(text).map(singular);
}

/**
 * A name's words as one string, so names that differ only in case, punctuation, or a plural are
 * equal.
 */
export function phraseOf(text: string): string {
  return keysOf(text).join(" ");
}

/** The names a member or term goes by, with its title first. */
export function namesOf({ title, aliases = [] }: Pick<Named, "title" | "aliases">): string[] {
  return [title, ...aliases];
}

/** Exact title and alias matches in catalog order. Repeating a name on one entry counts once. */
export function namesByPhrase(entries: Iterable<Named>): ReadonlyMap<string, readonly string[]> {
  const byPhrase = new Map<string, string[]>();
  for (const entry of entries) {
    for (const phrase of new Set(namesOf(entry).map(phraseOf))) {
      const names = byPhrase.get(phrase) ?? [];
      names.push(entry.name);
      byPhrase.set(phrase, names);
    }
  }
  return byPhrase;
}

interface Candidate {
  readonly run: readonly string[];
  readonly entry: Named;
}

/** All titles and aliases that can start at a given word, in catalog order. */
export interface NameIndex {
  readonly byFirst: ReadonlyMap<string, readonly Candidate[]>;
}

/** Prepare the catalog once for the life of the ask box's vocabulary. */
export function indexNames(entries: Iterable<Named>): NameIndex {
  const keys = catalogKeys();
  const byFirst = new Map<string, Candidate[]>();
  for (const entry of entries) {
    for (const name of namesOf(entry)) {
      const run = keys(name);
      const first = run[0];
      if (first !== undefined) {
        const candidates = byFirst.get(first) ?? [];
        candidates.push({ run, entry });
        byFirst.set(first, candidates);
      }
    }
  }
  return { byFirst };
}

/**
 * In text order, only the longest names at each word can survive. A match that ends before or at
 * the furthest end so far is inside a longer one. One that extends past it is a partial overlap.
 */
function matchesIn(keys: readonly string[], { byFirst }: NameIndex): Match[] {
  const matches: Match[] = [];
  let furthest = 0;
  for (const [start, word] of keys.entries()) {
    const entries: Named[] = [];
    let end = furthest;
    for (const { run, entry } of byFirst.get(word) ?? []) {
      const to = start + run.length;
      if (to <= furthest || to < end || !run.every((key, i) => keys[start + i] === key)) {
        continue;
      }
      if (to > end) {
        entries.length = 0;
        end = to;
      }
      entries.push(entry);
    }
    if (end > furthest) {
      matches.push({ start, end, entries });
      furthest = end;
    }
  }
  return matches;
}

function ambiguities(words: readonly string[], matches: readonly Match[]): Ambiguous[] {
  const byWords = Map.groupBy(matches, ({ start, end }) => words.slice(start, end).join(" "));
  return [...byWords].flatMap(([phrase, group]) => {
    const entries = group.flatMap((match) => match.entries);
    return new Set(entries.map(meaningOf)).size > 1
      ? [{ words: phrase, names: [...new Set(entries.map(({ name }) => name))].toSorted() }]
      : [];
  });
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
export function spansIn(text: string, entries: readonly Named[] | NameIndex): NameSpan[] {
  const tokens = tokensOf(text);
  const keys = tokens.map(({ word }) => keyOf(word));
  const kept = matchesIn(keys, "byFirst" in entries ? entries : indexNames(entries));
  const spans: NameSpan[] = [];
  for (const group of kept) {
    const from = tokens[group.start]?.from ?? 0;
    const to = tokens[group.end - 1]?.to ?? from;
    if (from >= (spans.at(-1)?.to ?? 0)) {
      spans.push({
        from,
        to,
        words: text.slice(from, to),
        names: oneForEachMeaning(group.entries),
      });
    }
  }
  return spans;
}

/** One name for each thing the matches mean, in order, so a dimension two cubes have counts once. */
function oneForEachMeaning(entries: readonly Named[]): string[] {
  const byMeaning = Map.groupBy(
    entries.toSorted((a, b) => a.name.localeCompare(b.name)),
    meaningOf,
  );
  return [...byMeaning.values()].flatMap(([entry]) => (entry === undefined ? [] : [entry.name]));
}
