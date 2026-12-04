// The terms a new metric replaces (concept/metrics.md#terms): a term is a word with no data yet,
// so when a metric arrives under the same name, publishing the metric removes the term in the
// same commit, and the word means one thing again.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Context } from "../command.ts";
import { ifMissing } from "../repo/files.ts";
import { phraseOf } from "./match-names.ts";
import type { Term } from "../terms/term.ts";
import { dropTerm } from "../terms/edit.ts";
import { checkTerms, readTerms, TERMS_FILE } from "../terms/file.ts";

/** A metric's names: its title and its aliases. */
interface Named {
  readonly title: string;
  readonly aliases?: readonly string[] | undefined;
}

const phrasesOf = ({ title, aliases = [] }: Named): string[] =>
  [title, ...aliases].map(phraseOf).filter((phrase) => phrase !== "");

/** The terms that go by one of the metric's names, in the file's order. */
export async function termsReplacedBy(context: Context, metric: Named): Promise<Term[]> {
  const names = new Set(phrasesOf(metric));
  const terms = await readTerms(context.repoDir);
  return terms.filter((term) => phrasesOf(term).some((phrase) => names.has(phrase)));
}

/**
 * What to tell the author about each term the metric replaces: that publishing removes it, and
 * which of its words the metric doesn't go by, so they can be kept as aliases.
 */
export function retireNotes(
  retires: readonly Term[],
  metric: Named,
  noun: "metric" | "segment" | "dimension" = "metric",
): string[] {
  const names = new Set(phrasesOf(metric));
  return retires.map((term) => {
    const lost = [term.title, ...(term.aliases ?? [])].filter((word) => !names.has(phraseOf(word)));
    const keep =
      lost.length === 0
        ? ""
        : ` The ${noun} doesn't go by ${lost.map((word) => `"${word}"`).join(", ")}: add ${lost.length === 1 ? "it as an alias" : "them as aliases"} to keep ${lost.length === 1 ? "it" : "them"}.`;
    return `Publishing removes the term "${term.title}" (${term.id}), which this ${noun} replaces.${keep}`;
  });
}

/**
 * terms.yml without these terms, for the publish to write beside the cube file: the file's new
 * text, or undefined to remove a file that would hold no terms. Nothing when no term goes.
 */
export async function withoutTerms(
  context: Context,
  retires: readonly Term[],
): Promise<{ readonly file: string; readonly text: string | undefined }[]> {
  const before = await readFile(join(context.repoDir, TERMS_FILE), "utf8").catch(
    ifMissing(undefined),
  );
  if (before === undefined || retires.length === 0) {
    return [];
  }
  const text = retires.reduce((kept, term) => dropTerm(kept, term.id), before);
  const left = checkTerms(text);
  const empty = "value" in left && left.value.length === 0;
  return [{ file: TERMS_FILE, text: empty ? undefined : text }];
}
