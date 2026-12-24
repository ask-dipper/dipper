// What feeds each dbt model in the client repo and what it feeds: the models its SQL names with
// ref() and the staging tables it names with source(). Read from the SQL files alone, so it holds
// for a model written by hand with Jinja a draft may not hold, and nothing asks the warehouse.
import { stripComments } from "../dbt/sql.ts";
import { perFile } from "../repo/live-files.ts";
import { modelSqlFiles } from "./dbt.ts";

/** What one model reads and which models read it. */
export interface Feeds {
  /** The models its SQL names with ref(), by name. */
  readonly models: string[];
  /** The staging tables its SQL names with source(), each as source.table, by name. */
  readonly sources: string[];
  /** The project's models whose SQL names it with ref(), by name. */
  readonly readBy: string[];
}

const NAME = String.raw`['"]([A-Za-z0-9_]+)['"]`;
/**
 * ref('model') or ref('package', 'model'), each also with keyword arguments such as version=1 or a
 * trailing comma. The model is the last name.
 */
const REF = new RegExp(
  String.raw`\bref\s*\(\s*(?:['"][^'"]+['"]\s*,\s*)?['"]([^'"]+)['"](?:\s*,\s*\w+\s*=[^)]*)?\s*,?\s*\)`,
  "g",
);
const SOURCE = new RegExp(String.raw`\bsource\s*\(\s*${NAME}\s*,\s*${NAME}\s*,?\s*\)`, "g");

const sorted = (names: Iterable<string>): string[] => [...new Set(names)].toSorted();

/**
 * The models and staging tables one model's SQL names. Only {# comments #} are left out: dbt renders
 * the Jinja in a SQL comment, so what it names there is read too.
 */
export function readsOf(sql: string): Pick<Feeds, "models" | "sources"> {
  const text = stripComments(sql);
  return {
    models: sorted([...text.matchAll(REF)].map((match) => match[1] ?? "")),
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
export async function readFeeds(repoDir: string): Promise<Map<string, Feeds>> {
  const reads = (await modelSqlFiles(repoDir)).map(({ name, entry }) => ({
    name,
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
