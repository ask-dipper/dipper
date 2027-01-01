// Metric and dimension names in a question being typed (concept/chat.md#metric-names-while-typing).
// discover's rule decides which words name what, so a word the box leaves alone doesn't come back
// as a question from the agent, and cmdk's scorer orders what an ambiguous word may mean.
import {
  indexNames,
  phraseOf,
  spansIn,
  type Metric,
  type Named,
  type NameIndex,
  nameScore,
} from "@dipper/core/browser";
import { skillNameLength } from "./skills.ts";

/** A metric or dimension a word may mean, with its one-line definition. */
export interface Meaning {
  /** The Cube member, such as sales.net_revenue. */
  readonly name: string;
  readonly title: string;
  readonly description?: string | undefined;
  readonly aliases: readonly string[];
}

/** The client's names and aliases, and what each member means. */
export interface Vocabulary {
  readonly index: NameIndex;
  readonly meanings: ReadonlyMap<string, Meaning>;
}

/** The metrics, and the dimensions they split by, as names a question can use. */
export function vocabularyOf(metrics: Iterable<Metric>): Vocabulary {
  const entries = new Map<string, Named>();
  const meanings = new Map<string, Meaning>();
  for (const { name, title, description, aliases, splitBy } of metrics) {
    entries.set(name, { name, kind: "measure", title, aliases });
    meanings.set(name, { name, title, description, aliases });
    for (const dimension of splitBy) {
      entries.set(dimension.name, {
        name: dimension.name,
        kind: "dimension",
        title: dimension.title,
      });
      meanings.set(dimension.name, { ...dimension, aliases: [] });
    }
  }
  return { index: indexNames(entries.values()), meanings };
}

/** What the person chose a word to mean: the word, as phraseOf spells it, to the member. */
export type Choices = ReadonlyMap<string, string>;

/** A metric tag, such as [net revenue](metric:sales.net_revenue), for a Cube member. */
export const METRIC_TAG = /\[([^\]]*)\]\(metric:([\w.]+)\)/g;

/** The choices the tags in earlier questions made, so each word is chosen once a conversation. */
export function choicesIn(questions: readonly string[]): Choices {
  return new Map(
    questions.flatMap((question) =>
      [...question.matchAll(METRIC_TAG)].map(
        ([, words = "", member = ""]) => [phraseOf(words), member] as const,
      ),
    ),
  );
}

/** Words that name a metric or dimension, by where they are in a text. */
export interface Tagged {
  readonly from: number;
  readonly to: number;
  readonly words: string;
  /** What the words mean. None while they may mean several things and the person hasn't chosen. */
  readonly meaning: Meaning | undefined;
  /** What the words may mean, the closest first. */
  readonly candidates: readonly Meaning[];
}

/** Words a tag can't hold: its own brackets would end it early. */
const UNTAGGABLE = /[[\]()]/;

/** Whether the words are only part of a longer code name, such as orders in fct_orders__daily. */
const insideName = (text: string, { from, to }: { from: number; to: number }): boolean =>
  /(?:_|\w\.)$/u.test(text.slice(0, from)) || /^(?:_|\.\w)/u.test(text.slice(to));

/**
 * The words of the text that name metrics and dimensions, with what each means. Part of a model's,
 * file's, or column's name is none of them: a tag inside it would change the name. A skill's /name at
 * the start is none of them: a tag inside it would stop the skill from running.
 */
export function taggedIn(
  text: string,
  { index, meanings }: Vocabulary,
  choices: Choices,
): Tagged[] {
  const skill = skillNameLength(text);
  return spansIn(text, index)
    .filter((span) => span.from >= skill && !UNTAGGABLE.test(span.words) && !insideName(text, span))
    .flatMap(({ from, to, words, names }) => {
      const candidates = names
        .flatMap((name) => meanings.get(name) ?? [])
        .toSorted((a, b) => closeness(b, words) - closeness(a, words));
      const chosen = choices.get(phraseOf(words));
      const meaning =
        candidates.length === 1 ? candidates[0] : candidates.find(({ name }) => name === chosen);
      return candidates.length === 0 ? [] : [{ from, to, words, meaning, candidates }];
    });
}

/** How close a meaning's title is to the words, by cmdk's scorer. */
const closeness = ({ title, aliases }: Meaning, words: string): number =>
  nameScore(title, words, [...aliases]);

/** A tag for the words, in the format the agent's answers use. */
export const tagOf = (words: string, member: string): string => `[${words}](metric:${member})`;

/** The text with each word that has a meaning as a tag. */
export function withTags(text: string, tagged: readonly Tagged[]): string {
  let out = "";
  let at = 0;
  for (const { from, to, words, meaning } of tagged) {
    if (meaning !== undefined) {
      out += text.slice(at, from) + tagOf(words, meaning.name);
      at = to;
    }
  }
  return out + text.slice(at);
}

/** One line that says what a meaning is, for a hover. */
export const definitionOf = ({ title, description }: Meaning): string =>
  description === undefined ? title : `${title}: ${description}`;
