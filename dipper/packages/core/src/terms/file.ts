// Business terms with no data yet, from the client repo's terms.yml (concept/metrics.md#terms).
// Everyone sees every term, since a term holds no data.
import Type from "typebox";
import { namesByPhrase, namesOf, phraseOf, type Named } from "../model/match-names.ts";
import { checkRepoFile, itemsOf } from "../repo/files.ts";
import { checkYaml, type Checked } from "../parse.ts";
import type { Term } from "./term.ts";

export const TERMS_FILE = "terms.yml";

/** A term id, such as wholesale_account. */
const ID = /^[a-z][a-z0-9_]*$/;

const TermEntry = Type.Object(
  {
    title: Type.String({ minLength: 1 }),
    aliases: Type.Optional(Type.Array(Type.String({ minLength: 1 }))),
    description: Type.String({ minLength: 1 }),
  },
  { additionalProperties: false },
);

const TermsFile = Type.Record(Type.String(), TermEntry);

/** The repo's terms, sorted by id. None when terms.yml is missing. Throws when it has problems. */
export async function readTerms(repoDir: string): Promise<Term[]> {
  return itemsOf(
    await checkTermsFile(repoDir),
    (problems) =>
      `${TERMS_FILE} has problems, so Dipper can't tell which words have no data yet: ${problems.join(" ")} Run workspace.validate.`,
  );
}

/** Reads and checks terms.yml. Undefined when the repo has none. */
export async function checkTermsFile(repoDir: string): Promise<Checked<Term[]> | undefined> {
  return checkRepoFile(repoDir, TERMS_FILE, checkTerms);
}

/** Parses terms.yml's text. Each id is lowercase, and no two terms share a title or alias. */
export function checkTerms(text: string): Checked<Term[]> {
  const checked = checkYaml(TermsFile, text, {});
  if ("problems" in checked) {
    return checked;
  }
  const terms = Object.entries(checked.value)
    .map(([id, entry]): Term => ({ id, ...entry }))
    .toSorted((a, b) => a.id.localeCompare(b.id));
  const problems = [
    ...terms
      .filter(({ id }) => !ID.test(id))
      .map(
        ({ id }) =>
          `${id} isn't a term id. Use lowercase letters, digits, and underscores, such as wholesale_account.`,
      ),
    ...sharedNames(terms),
  ];
  return problems.length === 0 ? { value: terms } : { problems };
}

/** The term as discover's name matching reads it. */
export function namedTerm({ id, title, aliases }: Term): Named {
  return { name: id, kind: "term", title, aliases };
}

/**
 * Warnings for each term name that a metric or dimension also has. Discover then asks which one a
 * question means, which is right only while the data is arriving.
 */
export function clashesWithCubeModel(terms: readonly Term[], members: readonly Named[]): string[] {
  if (terms.length === 0) {
    return [];
  }
  const byPhrase = namesByPhrase(members);
  return terms.flatMap((term) =>
    namesOf(term).flatMap((name) => {
      const phrase = phraseOf(name);
      if (phrase === "") {
        return [];
      }
      const list = [...new Set(byPhrase.get(phrase))].toSorted();
      return list.length === 0
        ? []
        : [
            `The term ${term.id} shares the name "${name}" with ${list.join(", ")}, so discover asks which one a question means. Once the data has arrived, move the word to the metric or dimension and remove the term.`,
          ];
    }),
  );
}

/** Problems for each name that more than one term has. */
function sharedNames(terms: readonly Term[]): string[] {
  const byPhrase = namesByPhrase(terms.map(namedTerm));
  return [...byPhrase].flatMap(([phrase, ids]) =>
    phrase !== "" && ids.length > 1
      ? [`The terms ${ids.join(", ")} are all called "${phrase}". Give the word to one term.`]
      : [],
  );
}
