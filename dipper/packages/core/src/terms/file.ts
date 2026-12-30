// Business terms with no data yet, one Markdown file each in the client repo's terms folder
// (concept/metrics.md#terms). Everyone sees every term, since a term holds no data.
import type { Dirent } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import Type from "typebox";
import { Value } from "typebox/value";
import { CommandError, ifMissing } from "../errors.ts";
import { namesByPhrase, namesOf, phraseOf, type Named } from "../model/match-names.ts";
import type { Checked } from "../parse.ts";
import { repoText, type FileReport } from "../repo/files.ts";
import { DocumentFields } from "../schema/document.ts";
import { readDocument } from "../markdown.ts";
import { strict } from "../strict.ts";
import { MAX_DEFINITION, TermId, type Term } from "./term.ts";

export const TERMS_DIR = "terms";
/** Where an older Dipper kept every term. context.upgrade converts it. */
export const OLD_TERMS_FILE = "terms.yml";

const ENDING = ".md";

/** The term's path in the client repo. */
export const termFile = (id: string): string => `${TERMS_DIR}/${id}${ENDING}`;

const TermHeader = Type.Object({ type: Type.Literal("term"), ...DocumentFields }, strict);

/** Reads one term's file. Its id is the file's name, and its definition is the body. */
export function checkTerm(id: string, text: string): Checked<Term> {
  const named: boolean = Value.Check(TermId, id);
  if (!named) {
    return {
      problems: [
        `${id} isn't a term id. Use lowercase letters, digits, and underscores, such as wholesale_account.`,
      ],
    };
  }
  const read = readDocument(TermHeader, text);
  if ("problems" in read) {
    return read;
  }
  const { type: _type, ...fields } = read.value.header;
  const description = definitionIn(read.value.body);
  if (description === "") {
    return { problems: ["Say what the term means under its front matter."] };
  }
  return description.length > MAX_DEFINITION
    ? { problems: [`Keep the definition to ${MAX_DEFINITION.toLocaleString("en-US")} characters.`] }
    : { value: { id, ...fields, description } };
}

/** The body without the blank lines around it. Its first line keeps its indent. */
export const definitionIn = (body: string): string =>
  body.replace(/^(?:[ \t]*\r?\n)+/u, "").trimEnd();

/** What the terms folder holds: the terms that read, by id, and a report for each file. */
interface TermsFolder {
  readonly terms: readonly Term[];
  readonly reports: readonly FileReport[];
}

/** Reads and checks every term. A name two terms share is a problem in each one's file. */
export async function checkTerms(repoDir: string): Promise<TermsFolder> {
  const entries = await readdir(join(repoDir, TERMS_DIR), { withFileTypes: true }).catch(
    ifMissing<Dirent[]>([]),
  );
  const read = await Promise.all(
    entries.map(async (entry) => readEntry(repoDir, entry.name, entry.isFile())),
  );
  const found = read
    .filter((each) => each !== undefined)
    .toSorted((a, b) => a.file.localeCompare(b.file));
  const terms = found.flatMap(({ checked }) => ("value" in checked ? [checked.value] : []));
  const reports = found.map(({ file, checked }) => ({
    file,
    problems:
      "problems" in checked ? checked.problems : sharedNames(terms, new Set([checked.value.id])),
  }));
  const old = (await repoText(repoDir, OLD_TERMS_FILE)) === undefined ? [] : [OLD_REPORT];
  return { terms, reports: [...old, ...reports] };
}

const OLD_REPORT: FileReport = {
  file: OLD_TERMS_FILE,
  problems: [
    "Each term has a Markdown file of its own now. Check what will change with context.upgrade.preview, then convert this file with context.upgrade.",
  ],
};

async function readEntry(
  repoDir: string,
  name: string,
  isFile: boolean,
): Promise<{ readonly file: string; readonly checked: Checked<Term> } | undefined> {
  const file = `${TERMS_DIR}/${name}`;
  if (!isFile || !name.endsWith(ENDING)) {
    return { file, checked: { problems: [`Only terms go here, each as ${termFile("<id>")}.`] } };
  }
  const text = await repoText(repoDir, file);
  return text === undefined
    ? undefined
    : { file, checked: checkTerm(name.slice(0, -ENDING.length), text) };
}

/** The repo's terms, sorted by id. Throws when a file has problems, or is still in the old format. */
export async function readTerms(repoDir: string): Promise<Term[]> {
  const { terms, reports } = await checkTerms(repoDir);
  const old = reports.find(({ file }) => file === OLD_TERMS_FILE);
  if (old !== undefined) {
    throw new CommandError("invalid_file", `${OLD_TERMS_FILE}: ${old.problems.join(" ")}`);
  }
  const wrong = reports.filter(({ problems }) => problems.length > 0);
  if (wrong.length > 0) {
    const problems = new Set(
      wrong.flatMap(({ file, problems: each }) => each.map((problem) => `${file}: ${problem}`)),
    );
    throw new CommandError(
      "invalid_file",
      `The terms have problems, so Dipper can't tell which words have no data yet: ${[...problems].join(" ")} Run workspace.validate.`,
    );
  }
  return terms.toSorted((a, b) => a.id.localeCompare(b.id));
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

/** Problems for each name that more than one term has, where one of them is among `ids`. */
export function sharedNames(terms: readonly Term[], ids: ReadonlySet<string>): string[] {
  const byPhrase = namesByPhrase(terms.map(namedTerm));
  return [...byPhrase].flatMap(([phrase, sharing]) =>
    phrase !== "" && sharing.length > 1 && sharing.some((id) => ids.has(id))
      ? [`The terms ${sharing.join(", ")} are all called "${phrase}". Give the word to one term.`]
      : [],
  );
}
