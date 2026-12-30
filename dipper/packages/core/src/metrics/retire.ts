// The terms a new metric replaces (concept/metrics.md#terms): a term is a word with no data yet,
// so when a metric arrives under the same name, publishing the metric removes the term in the
// same commit, and the word means one thing again.
import type { Context } from "../command.ts";
import type { RepoChange } from "../repo/files.ts";
import { namesOf, phraseOf, type Named } from "../model/match-names.ts";
import type { Term } from "../terms/term.ts";
import { isRestricted, termFile, termsFor } from "../terms/file.ts";

type Wording = Pick<Named, "title" | "aliases">;

const phrasesOf = (entry: Wording): string[] =>
  namesOf(entry)
    .map(phraseOf)
    .filter((phrase) => phrase !== "");

/**
 * The terms that go by one of the metric's names, by id. One the person can't read stays, unsaid,
 * and so does one that isn't for everyone or is always included. Those need their own approval,
 * tied to the file the admin saw. Publishing a metric mustn't bypass that decision.
 */
export async function termsReplacedBy(context: Context, metric: Wording): Promise<Term[]> {
  const names = new Set(phrasesOf(metric));
  const terms = (await termsFor(context)).filter(
    (term) => !isRestricted(term) && term.activation !== "always",
  );
  return terms.filter((term) => phrasesOf(term).some((phrase) => names.has(phrase)));
}

/**
 * What to tell the author about each term the metric replaces: that publishing removes it, and
 * which of its words the metric doesn't go by, so they can be kept as aliases.
 */
export function retireNotes(
  retires: readonly Term[],
  metric: Wording,
  noun: "metric" | "segment" | "dimension" = "metric",
): string[] {
  const names = new Set(phrasesOf(metric));
  return retires.map((term) => {
    const lost = namesOf(term).filter((word) => !names.has(phraseOf(word)));
    const keep =
      lost.length === 0
        ? ""
        : ` The ${noun} doesn't go by ${lost.map((word) => `"${word}"`).join(", ")}: add ${lost.length === 1 ? "it as an alias" : "them as aliases"} to keep ${lost.length === 1 ? "it" : "them"}.`;
    return `Publishing removes the term "${term.title}" (${term.id}), which this ${noun} replaces.${keep}`;
  });
}

/** The files these terms are kept in, for the publish to remove beside the cube file it writes. */
export const withoutTerms = (retires: readonly Term[]): RepoChange[] =>
  retires.map(({ id }) => ({ file: termFile(id), text: undefined }));

/** What a commit adds about the terms, which anyone who reads the repo's history sees. */
export function inPlaceOf(retires: readonly Term[]): string {
  const said = [
    ...retires.filter((term) => !isRestricted(term)).map(({ title }) => `the term "${title}"`),
    ...(retires.some(isRestricted) ? ["a restricted term"] : []),
  ];
  return said.length === 0 ? "" : `, in place of ${said.join(", ")}`;
}
