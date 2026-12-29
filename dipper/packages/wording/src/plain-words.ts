// The words Dipper's data work runs on, each with what to say to a person who has never built a
// data pipeline. Chat's writing rules list them (agents.ts), and a page's plain texts may not use
// the ones in `avoid` (jargon.ts), so chat and pages explain a word one way.

/** One word of Dipper's data work, and how to say it to someone new to it. */
interface PlainWord {
  /** The word as commands, results, and developers use it. */
  readonly word: string;
  /** The words to use with a person instead, or beside it the first time. */
  readonly say: string;
  /** What it means for the person, in a short sentence. */
  readonly means: string;
  /** Set for a word someone good with data uses as it is, even when they are not technical. */
  readonly dataWord?: true;
  /** The words a page's plain text must not use, matched whole, so a plural is its own entry. */
  readonly avoid?: readonly string[];
}

export const PLAIN_WORDS: readonly PlainWord[] = [
  {
    word: "source",
    say: "source",
    means: "The outside tool or API the data comes from, such as Shopify.",
  },
  {
    word: "pipe",
    say: "connector",
    avoid: ["pipe", "pipes"],
    means: "The saved setup that tells Dipper how to pull one source's data.",
  },
  {
    word: "load",
    say: "load",
    means: "One run that copies a source's data into the brand's own data.",
  },
  {
    word: "check, sample load, scratch dataset",
    say: "test load",
    avoid: ["sample load", "scratch dataset"],
    means:
      "Pulls a small sample into a test area that no chart or metric reads, to see that the connector works and what the data looks like. Nothing in Dipper changes.",
  },
  {
    word: "publish a pipe",
    say: "turn the connector on",
    means:
      "Saves the connector for the whole team and sets up its real load, which copies the data into the brand's own data. An admin does it. It runs only when someone starts it until its schedule is switched on.",
  },
  {
    word: "schedule, cadence",
    say: "schedule",
    avoid: ["cadence"],
    means:
      "How often a load runs by itself: every hour, day, or week. While it is off, the data updates only when someone starts a load.",
  },
  {
    word: "lake, warehouse, raw dataset",
    say: "the brand's data",
    avoid: ["lake", "warehouse", "raw dataset", "raw datasets"],
    means: "Where the loaded data is kept. Loaded data can't be charted until a cube reads it.",
  },
  {
    word: "dbt model, mart, staging",
    say: "table",
    avoid: ["dbt model", "dbt models", "mart", "marts", "staging"],
    means:
      "A tidy table built from the loaded data, such as one row for each order, ready for metrics to read.",
  },
  {
    word: "cube",
    say: "cube",
    means:
      "A set of metrics about one thing, such as orders, with the ways to split them. Once a cube is published, its data shows up in Dipper to ask about and chart.",
  },
  {
    word: "metric",
    say: "metric",
    means: "A number with one agreed definition, such as net revenue.",
    dataWord: true,
  },
  {
    word: "dimension",
    say: "a way to split or filter",
    avoid: ["dimension", "dimensions"],
    means: "What a metric is broken down or filtered by, such as channel or order date.",
    dataWord: true,
  },
  {
    word: "draft",
    say: "draft",
    means: "A change that is saved but not live. Nobody's numbers or pages change yet.",
  },
  {
    word: "preview",
    say: "preview",
    means: "Shows what a draft would look like with real numbers. It changes nothing.",
  },
  {
    word: "publish",
    say: "publish",
    means: "Makes a draft live for everyone who may see it. Dipper always asks the person first.",
  },
];

/**
 * The list as lines for an agent's prompt: the word, what to say, and what it means. Someone good
 * with data needs none for the words they use themselves.
 */
export function plainWordLines(goodWithData: boolean): string {
  return PLAIN_WORDS.filter(({ dataWord }) => !(goodWithData && dataWord === true))
    .map(({ word, say, means }) =>
      word === say ? `- ${word}: ${means}` : `- ${word}: say "${say}". ${means}`,
    )
    .join("\n");
}
