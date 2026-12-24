// How discover finds and ranks entries by the words typed (concept/interface.md): by whole words,
// and by spelling for a word no entry has, with the scorer the app's search box uses.
import { catalogKeys } from "../model/match-names.ts";
import { matchScore } from "./name-score.ts";

/** What a search reads in an entry: its name, title, description, aliases, and what it shows. */
export interface Searchable {
  readonly title: string;
  readonly description?: string;
  readonly aliases?: readonly string[];
  readonly shows?: readonly string[];
  readonly exact?: true;
}

interface Catalog<T> {
  readonly entries: readonly T[];
  readonly nameOf: (entry: T) => string;
}

/** A shorter word is too often one letter off another word. */
const NEAR_MIN_LENGTH = 4;
/** Letters scattered across a title score under this, and a misspelled word of it over it. */
const NEAR_FLOOR = 0.095;
/** Longer text is a question, not a name, so its spelling ranks nothing. */
const MOST_LETTERS = 60;

/** Reading each unknown word against every entry takes time, so a long text has only its first read. */
const MOST_MISSPELLED = 20;

export interface Finder {
  /** The entries that match: exact ones first, then the most words, then the nearest spelling. */
  readonly find: <T extends Searchable>(catalog: Catalog<T>) => T[];
  /** Whether every entry found so far was by its spelling alone. */
  readonly onlyNear: () => boolean;
}

/** Everything a search reads in each entry, as one text. */
export const textsOf = <T extends Searchable>({ entries, nameOf }: Catalog<T>): string[] =>
  entries.map((entry) => {
    const { title, description = "", aliases = [], shows = [] } = entry;
    return [nameOf(entry), title, description, ...aliases, ...shows].join(" ");
  });

/**
 * A search for the words over several catalogs. `texts` are those of all of them, since a word is
 * only read as misspelled when no entry in any has it.
 */
export function finder(text: string, words: readonly string[], texts: readonly string[]): Finder {
  const keys = catalogKeys();
  const known = new Set(texts.flatMap((each) => keys(each)));
  const misspelled = words
    .filter(
      (word) => word.length >= NEAR_MIN_LENGTH && word.length <= MOST_LETTERS && !known.has(word),
    )
    .slice(0, MOST_MISSPELLED);
  const nearness = ({ title, aliases = [] }: Searchable): number => {
    const scores = misspelled.map((word) => matchScore(title, word, aliases));
    return scores.filter((score) => score >= NEAR_FLOOR).reduce((sum, score) => sum + score, 0);
  };
  const spelled = ({ title, aliases = [] }: Searchable): number =>
    text.length > MOST_LETTERS ? 0 : matchScore(title, text, aliases);
  let byWord = false;
  return {
    onlyNear: () => !byWord,
    find: ({ entries, nameOf }) => {
      if (words.length === 0) {
        return entries.toSorted((a, b) => nameOf(a).localeCompare(nameOf(b)));
      }
      const scored = entries.map((entry) => {
        const own = new Set(textsOf({ entries: [entry], nameOf }).flatMap((each) => keys(each)));
        const whole = words.filter((word) => own.has(word)).length;
        return { entry, whole, near: nearness(entry), exact: entry.exact === true ? 1 : 0 };
      });
      byWord ||= scored.some(({ whole }) => whole > 0);
      return scored
        .filter(({ whole, near }) => whole + near > 0)
        .map((each) => ({ ...each, spelled: spelled(each.entry) }))
        .toSorted(
          (a, b) =>
            b.exact - a.exact ||
            b.whole + b.near - (a.whole + a.near) ||
            b.spelled - a.spelled ||
            nameOf(a.entry).localeCompare(nameOf(b.entry)),
        )
        .map(({ entry }) => entry);
    },
  };
}
