// The levels of technical language a person can pick (concept/chat.md#how-technical-it-talks), least
// technical first. Core's Fluency lists the same ids, and TypeScript fails where the two differ.

export const LEVELS = [
  {
    id: "plain",
    label: "Not technical",
    description: "Everyday words, with no SQL or jargon.",
    style: [],
  },
  {
    id: "data",
    label: "Good with data",
    description: "Talks about tables, metrics and SQL, but not how the data gets there.",
    style: [],
  },
  {
    id: "technical",
    label: "Technical",
    description: "Uses terms like pipeline and ETL, and explains tools like dbt.",
    style: [],
  },
  {
    id: "engineer",
    label: "Data engineer",
    description: "Full technical language, with model names, file paths and exact errors.",
    style: [],
    identifiers: true,
  },
] as const;

export type Level = (typeof LEVELS)[number]["id"];

const rank = (level: Level): number => LEVELS.findIndex(({ id }) => id === level);

/** Whether someone at `level` reads what is written for `least`. */
export const atLeast = (level: Level, least: Level): boolean => rank(level) >= rank(least);
