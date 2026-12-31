// The glossary older Dippers kept in the client repo becomes ordinary notes, one for each term
// (concept/business-context.md#notes). Only the database update and the check before it use this. The
// files stay as they were, and nothing reads them again once the notes are made.
import Type from "typebox";
import { Value } from "typebox/value";
import type { NoteHome } from "../brand-context.ts";
import { rowsOf, type Queries } from "../db/sql.ts";
import { CommandError } from "../errors.ts";
import { NoteText, writeBody } from "../notes/document.ts";
import { newSubjectId } from "../repo/subject.ts";
import type { LegacyTerm } from "../terms/history.ts";
import type { Term } from "../terms/term.ts";

const Kept = Type.Object({ kept: Type.Boolean() });
const KEPT = `SELECT to_regclass('note') IS NOT NULL
  AND to_regclass('personal_preference') IS NOT NULL AS kept`;
const Home = Type.Object({ here: Type.Boolean(), elsewhere: Type.Boolean() });
const HOME = `WITH kept AS (
    SELECT workspace FROM note UNION SELECT workspace FROM personal_preference
  ) SELECT EXISTS (SELECT 1 FROM kept WHERE workspace = $1) AS here,
    EXISTS (SELECT 1 FROM kept WHERE workspace <> $1) AS elsewhere`;

/**
 * Why terms can't become notes here, as a fixed code: nothing says which workspace they belong to, or
 * everything else in the database belongs to another one. It also runs on a database from before
 * notes.
 */
export async function termHomeProblem(
  sql: Queries,
  workspace: string | undefined,
): Promise<"missing_workspace" | "other_workspace" | undefined> {
  if (workspace === undefined) {
    return "missing_workspace";
  }
  if (rowsOf(Kept, (await sql.query(KEPT)).rows)[0]?.kept !== true) {
    return undefined;
  }
  const [found] = rowsOf(Home, (await sql.query(HOME, [workspace])).rows);
  return found?.elsewhere === true && !found.here ? "other_workspace" : undefined;
}

const REFUSED = {
  // An up-to-date database is what subject.initialize needs, so a hand edit is the way out.
  missing_workspace: () =>
    `Each term becomes a note, and access.yaml doesn't say which workspace they belong to. Add this line to access.yaml, commit it, and update the database again: workspaceId: ${newSubjectId()}`,
  other_workspace: () =>
    "Each term becomes a note, and the database's notes and preferences belong to another workspace. Check that Dipper is set to this workspace's database and client repo. If its access.yaml lost its workspaceId, put the old one back from Git.",
};

/**
 * Why the terms couldn't be read, as a fixed code. The error itself names a term, which not
 * everyone who updates the database may open, so only the check on the stack's own machine shows it.
 */
export const termReadProblem = (error: unknown): "unreadable_terms" | "unreadable_history" =>
  error instanceof CommandError && ["invalid_file", "conflict"].includes(error.code)
    ? "unreadable_terms"
    : "unreadable_history";

const ADVICE =
  "Compare it with the last version in Git that worked. It has to be a plain file named after the term's id, with type: term and a title between --- lines, and what the term means under them. In terms.yml, each term needs a title and a description. A term in both places has to say the same in each.";

/**
 * The file to fix and fixed advice, and nothing a person wrote in it: the error can quote names from
 * its header. Undefined for any other error.
 */
export function termToFix(error: unknown): string | undefined {
  if (!(error instanceof CommandError) || termReadProblem(error) !== "unreadable_terms") {
    return undefined;
  }
  // terms/history.ts starts these with the file's path.
  const file = /^(terms\/.+?|terms\.yml|terms)(?:: | and )/u.exec(error.message)?.[1];
  return `${file ?? "A file in terms, or terms.yml"}: ${ADVICE}`;
}

const UNREAD = {
  unreadable_terms:
    "Each term becomes a note, and some of the client repo's terms can't be read. To see which file, run stack.migrate on the machine Dipper runs on, with --local and checkContext set to true (docs/context-upgrade.md has the command). Fix the file, commit it, and update the database again.",
  unreadable_history:
    "Each term becomes a note, with what it said before, and Dipper couldn't read the client repo's terms or their Git history. Check that Dipper can open the folder and run Git in it, and update the database again.",
};

const NOTE = "INSERT INTO note (workspace, id, version) VALUES ($1, $2, $3)";
/** Everyone may open the workspace, as everyone could read a term no audience closed. */
const SUBJECT = `INSERT INTO note_subject (workspace, note, kind, id, place)
  VALUES ($1, $2, 'workspace', $1, 0)`;
const REVISION = `INSERT INTO note_revision (workspace, note, id, person, email, at, base, body)
  VALUES ($1, $2, $3, $4, $5, coalesce($6::timestamptz, now()), $7, $8::jsonb)`;
/** Every publication needs an operation. No audit row has this one, and it doesn't name the term. */
const PUBLISHED = `INSERT INTO note_action
  (workspace, note, what, person, email, at, revision, operation)
  VALUES ($1, $2, 'published', $3, $4, coalesce($5::timestamptz, now()), $6, $7)`;

/** Who wrote a version no commit holds. */
const UNKNOWN = "unknown";

const bodyOf = ({ id: _id, description, ...fields }: Term) =>
  writeBody({ ...fields, text: description });

/** Whether the words move whole but have to be cut before anyone can change them. */
export const tooLong = ({ versions }: LegacyTerm): boolean =>
  !Value.Check(NoteText, versions.at(-1)?.term.description);

/**
 * Makes each term an ordinary published note about the workspace, each version one of its revisions,
 * with who wrote it, when, and who may read it. Rejects, so the update changes nothing, when it can't
 * tell whose they are or can't read one.
 */
async function moveTermsToNotes(
  tx: Queries,
  terms: () => Promise<readonly LegacyTerm[]>,
  home: () => Promise<NoteHome>,
): Promise<void> {
  const found = await terms().catch((error: unknown) => {
    const problem = termReadProblem(error);
    // Whatever else went wrong isn't about one term, so the server's log may say it.
    const cause = problem === "unreadable_history" ? { cause: error } : {};
    throw new Error(UNREAD[problem], cause);
  });
  if (found.length === 0) {
    return;
  }
  const { workspace, personOf } = await home();
  const problem = await termHomeProblem(tx, workspace);
  if (problem !== undefined) {
    throw new Error(REFUSED[problem]());
  }
  // Someone access.yaml doesn't list gets an ID nobody has, the same one for all they wrote.
  const authors = new Map<string, string>();
  const authorOf = (email: string): string => {
    const person = authors.get(email) ?? personOf(email) ?? newSubjectId();
    authors.set(email, person);
    return person;
  };
  for (const { versions } of found) {
    const note = newSubjectId();
    await tx.query(NOTE, [workspace, note, versions.length]);
    await tx.query(SUBJECT, [workspace, note]);
    let base: string | null = null;
    for (const { term, at = null, author } of versions) {
      const email = author === undefined || author === "" ? UNKNOWN : author;
      const person = authorOf(email);
      const revision = newSubjectId();
      const body = JSON.stringify(bodyOf(term));
      await tx.query(REVISION, [workspace, note, revision, person, email, at, base, body]);
      const operation = `legacy_term:${revision}`;
      await tx.query(PUBLISHED, [workspace, note, person, email, at, revision, operation]);
      base = revision;
    }
  }
}

/** The change that makes the notes. The check before an update looks at terms only until then. */
export const TERM_NOTES = [
  async (
    tx: Queries,
    moved: {
      readonly terms: () => Promise<readonly LegacyTerm[]>;
      readonly noteHome: () => Promise<NoteHome>;
    },
  ): Promise<void> => moveTermsToNotes(tx, moved.terms, moved.noteHome),
];
