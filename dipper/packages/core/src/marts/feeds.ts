// What feeds each dbt model in the client repo and what it feeds: the models its SQL names with
// ref() and the staging tables it names with source(). Read from the SQL files alone, so it holds
// for a model written by hand with Jinja a draft may not hold, and nothing asks the warehouse.
import { basename } from "node:path";
import { perFile, type LiveFile } from "../repo/live-files.ts";

/** What one model reads and which models read it. */
export interface Feeds {
  /** The models its SQL names with ref(), by name. */
  readonly models: string[];
  /** The staging tables its SQL names with source(), each as source.table, by name. */
  readonly sources: string[];
  /** The project's models whose SQL names it with ref(), by name. */
  readonly readBy: string[];
}

const NAME = String.raw`['"]([^'"]+)['"]`;
/** ref('model') or ref('package', 'model'), each also with a version: the model is the last name. */
const REF = new RegExp(
  String.raw`\bref\s*\(\s*(?:${NAME}\s*,\s*)?${NAME}(?:\s*,\s*\w+\s*=[^)]*)?\s*,?\s*\)`,
  "g",
);
const SOURCE = new RegExp(String.raw`\bsource\s*\(\s*${NAME}\s*,\s*${NAME}\s*,?\s*\)`, "g");

// Fold only quoted name pieces. Removal checks and lineage must see the same
// literal ref/source arguments the draft parser accepts, even inside another macro.
const PIECES =
  /(?:'[A-Za-z0-9_]+'|"[A-Za-z0-9_]+")(?:\s*~\s*(?:'[A-Za-z0-9_]+'|"[A-Za-z0-9_]+"))+/g;

/** A SQL comment or quoted text, whichever starts first: neither counts inside the other. */
const COMMENT_OR_TEXT = /--[^\n]*|\/\*[\s\S]*?\*\/|'[^']*'|"[^"]*"/g;

/** A Jinja comment or tag, whichever starts first: a {# inside a tag is that tag's text. */
const JINJA = /\{#[\s\S]*?#\}|\{%[\s\S]*?%\}|\{\{[\s\S]*?\}\}/g;

const withoutJinjaComments = (sql: string): string =>
  sql.replace(JINJA, (found) => (found.startsWith("{#") ? " " : found));

const joinPieces = (text: string): string =>
  text.replace(PIECES, (pieces) => `'${pieces.replace(/['"~\s]/g, "")}'`);

/** The SQL without its comments, so a model named only in one isn't counted as read. */
export function withoutComments(sql: string): string {
  return joinPieces(
    withoutJinjaComments(sql).replace(COMMENT_OR_TEXT, (found) =>
      /^['"]/.test(found) ? found : " ",
    ),
  );
}

const sorted = (names: Iterable<string>): string[] => [...new Set(names)].toSorted();

/**
 * The models and staging tables one model's SQL names. Each Jinja tag counts by itself too: dbt
 * renders one in an SQL comment, as in "-- depends_on: {{ ref('model') }}".
 */
export function readsOf(sql: string): Pick<Feeds, "models" | "sources"> {
  const tags = withoutJinjaComments(sql).match(JINJA) ?? [];
  const text = [withoutComments(sql), ...tags.map(joinPieces)].join("\n");
  return {
    models: sorted([...text.matchAll(REF)].map((match) => match[2] ?? "")),
    sources: sorted(
      [...text.matchAll(SOURCE)].map((match) => `${match[1] ?? ""}.${match[2] ?? ""}`),
    ),
  };
}

const readsIn = perFile(({ text }) => readsOf(text));

/** The feeds of a model, or none for one with no SQL file. */
export const feedsOf = (feeds: ReadonlyMap<string, Feeds>, model: string): Feeds =>
  feeds.get(model) ?? { models: [], sources: [], readBy: [] };

/** Every model with a SQL file in the client repo's dbt project, with what it reads and feeds. */
export function modelFeeds(sql: readonly LiveFile[]): Map<string, Feeds> {
  const reads = sql.map((entry) => ({
    name: basename(entry.file, ".sql"),
    ...readsIn(entry),
  }));
  const readers = new Map<string, string[]>();
  for (const { name, models } of reads) {
    for (const model of models) {
      const names = readers.get(model) ?? [];
      names.push(name);
      readers.set(model, names);
    }
  }
  return new Map(
    reads.map(({ name, models, sources }) => [
      name,
      {
        models,
        sources,
        readBy: sorted(readers.get(name) ?? []),
      },
    ]),
  );
}
