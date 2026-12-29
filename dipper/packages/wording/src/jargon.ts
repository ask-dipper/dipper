// The words plainer levels leave out, each with the first level that uses it and what to say before
// then. `wordingProblems` finds them in a text, matching whole words, so a plural is its own entry.
import type { Level } from "./levels.ts";
import { PLAIN_WORDS } from "./plain-words.ts";

type Jargon = Readonly<Record<string, { readonly from: Level; readonly instead: string }>>;

/** The words of data work, which chat's rules list too. */
const DATA_WORK: Jargon = Object.fromEntries(
  PLAIN_WORDS.flatMap(({ avoid = [], say, dataWord }) =>
    avoid.map((word) => [word, { from: dataWord ? "data" : "technical", instead: say }] as const),
  ),
);

/** Words only a page's text would slip into. */
export const JARGON: Jargon = {
  ...DATA_WORK,
  API: { from: "technical", instead: "outside service" },
  APIs: { from: "technical", instead: "outside services" },
  backfill: { from: "technical", instead: "load older data" },
  commit: { from: "technical", instead: "saved change" },
  commits: { from: "technical", instead: "saved changes" },
  ETL: { from: "technical", instead: "loading data" },
  join: { from: "data", instead: "link" },
  joins: { from: "data", instead: "links" },
  JSON: { from: "technical", instead: "text" },
  MCP: { from: "technical", instead: "connected tool" },
  pipeline: { from: "technical", instead: "data updates" },
  "primary key": { from: "data", instead: "what tells rows apart" },
  "ad-hoc": { from: "data", instead: "one-off" },
  dataset: { from: "data", instead: "data" },
  datasets: { from: "data", instead: "data" },
  schema: { from: "data", instead: "layout" },
  SQL: { from: "data", instead: "calculation" },
  Dagster: { from: "technical", instead: "the scheduler" },
  dbt: { from: "technical", instead: "data tables" },
  iframe: { from: "technical", instead: "sealed-off space" },
  Python: { from: "technical", instead: "custom calculation" },
  runtime: { from: "technical", instead: "app system" },
  sandbox: { from: "technical", instead: "sealed-off space" },
  scope: { from: "technical", instead: "access" },
  scopes: { from: "technical", instead: "access" },
  YAML: { from: "technical", instead: "settings file" },
};
