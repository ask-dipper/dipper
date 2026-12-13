// What feeds each dbt model in the client repo and what it feeds: the models its SQL names with
// ref() and the staging tables it names with source(). Read from the SQL files alone, so it holds
// for a model written by hand with Jinja a draft may not hold, and nothing asks the warehouse.
import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { projectFiles } from "./dbt.ts";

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
/** ref('model') or ref('package', 'model'): the model is the last name. */
const REF = new RegExp(String.raw`\bref\(\s*(?:${NAME}\s*,\s*)?${NAME}\s*\)`, "g");
const SOURCE = new RegExp(String.raw`\bsource\s*\(\s*${NAME}\s*,\s*${NAME}\s*,?\s*\)`, "g");

/** The SQL without its comments, so a model named only in one isn't counted as read. */
export function withoutComments(sql: string): string {
  return sql
    .replace(/--[^\n]*/g, " ")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/\{#[\s\S]*?#\}/g, " ");
}

const sorted = (names: Iterable<string>): string[] => [...new Set(names)].toSorted();

/** The models and staging tables one model's SQL names. */
export function readsOf(sql: string): Pick<Feeds, "models" | "sources"> {
  const text = withoutComments(sql);
  return {
    models: sorted([...text.matchAll(REF)].map((match) => match[2] ?? "")),
    sources: sorted(
      [...text.matchAll(SOURCE)].map((match) => `${match[1] ?? ""}.${match[2] ?? ""}`),
    ),
  };
}

/** The feeds of a model, or none for one with no SQL file. */
export const feedsOf = (feeds: ReadonlyMap<string, Feeds>, model: string): Feeds =>
  feeds.get(model) ?? { models: [], sources: [], readBy: [] };

/** Every model with a SQL file in the client repo's dbt project, with what it reads and feeds. */
export async function readFeeds(repoDir: string): Promise<Map<string, Feeds>> {
  const { files } = await projectFiles(repoDir);
  const reads = await Promise.all(
    files
      .filter((file) => file.endsWith(".sql"))
      .map(async (file) => ({
        name: basename(file, ".sql"),
        ...readsOf(await readFile(join(repoDir, file), "utf8")),
      })),
  );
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
