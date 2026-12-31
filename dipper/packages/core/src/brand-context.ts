// What is left of the brand context, which older Dippers kept on its own and is now an ordinary note
// (concept/business-context.md#notes): its tables as they were, what copies the file from before
// them, and what turns every version into a revision of that note. Only the database update, the
// check before it, and the repo's check use any of this.
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { checkedAccess } from "./access/access.ts";
import { instant, rowsOf, type Queries } from "./db/sql.ts";
import { repoText } from "./repo/files.ts";
import { newSubjectId } from "./repo/subject.ts";
import { DocumentFields } from "./schema/document.ts";
import { printDocument, readDocument } from "./markdown.ts";
import { strict } from "./strict.ts";

/** What it is called where nobody named it. */
const BRAND_TITLE = "Brand context";

const BrandHeader = Type.Object({ type: Type.Literal("brand"), ...DocumentFields }, strict);

/** The text, as publishing it took it. */
const BrandText = Type.String({ minLength: 1, pattern: "\\S" });

type BrandWords = Omit<Static<typeof BrandHeader>, "type"> & { readonly text: string };

export const BRAND_TABLES: string[] = [
  `CREATE TABLE IF NOT EXISTS brand_context (
    version integer PRIMARY KEY, text text NOT NULL, person text, at timestamptz NOT NULL
  )`,
];

/** Each version's Markdown. Null in versions from before, whose words are in `text`. */
export const BRAND_DOCUMENTS: string[] = [
  "ALTER TABLE brand_context ADD COLUMN IF NOT EXISTS document text",
];

/** A saved version. One without a document is only its text. */
function savedBrand(document: string | null, text: string): BrandWords {
  if (document === null) {
    return { title: BRAND_TITLE, text };
  }
  const read = readDocument(BrandHeader, document);
  if ("problems" in read) {
    throw new Error(`The saved brand context can't be read: ${read.problems.join(" ")}`);
  }
  const { type: _type, ...fields } = read.value.header;
  return { ...fields, text: read.value.body };
}

/**
 * Why a saved version can't be used, as a fixed code that says nothing of what it holds. Undefined
 * for one that is fine. Never throws.
 */
export function brandProblem(row: {
  readonly text: string;
  readonly document: string | null;
}): string | undefined {
  let words = row.text;
  if (row.document !== null) {
    const read = readDocument(BrandHeader, row.document);
    if ("problems" in read) {
      return "unreadable_document";
    }
    words = read.value.body;
  }
  if (!Value.Check(BrandText, words)) {
    return "blank_words";
  }
  return words.length > MAX_NOTE_TEXT ? "too_long" : undefined;
}

/** What a note may say when it is next changed. A longer text moves whole, and has to be cut then. */
const MAX_NOTE_TEXT = 20_000;

/** Who a workspace is and who is in it, as access.yaml has them when the note is made. */
export interface NoteHome {
  readonly workspace: string | undefined;
  /** The permanent ID of the one person with this email. Undefined when nobody has it now. */
  readonly personOf: (email: string) => string | undefined;
}

export function noteHome(accessYaml: string): NoteHome {
  const { workspaceId, people } = checkedAccess(accessYaml).file;
  return {
    workspace: workspaceId,
    personOf: (email) => {
      const id = people.find((each) => each.email.toLowerCase() === email.toLowerCase())?.id;
      return people.filter((each) => each.id === id).length === 1 ? id : undefined;
    },
  };
}

const Home = Type.Object({ any: Type.Boolean(), here: Type.Boolean(), elsewhere: Type.Boolean() });
const HOME = `WITH kept AS (
    SELECT workspace FROM note UNION SELECT workspace FROM personal_preference
  ) SELECT EXISTS (SELECT 1 FROM brand_context) AS any,
    EXISTS (SELECT 1 FROM kept WHERE workspace = $1) AS here,
    EXISTS (SELECT 1 FROM kept WHERE workspace IS DISTINCT FROM $1) AS elsewhere`;

/**
 * Why the brand context can't become a note here, as a fixed code: nothing says which workspace it
 * belongs to, or everything else in the database belongs to another one.
 */
export async function brandHomeProblem(
  sql: Queries,
  workspace: string | undefined,
): Promise<"missing_workspace" | "other_workspace" | undefined> {
  const [found] = rowsOf(Home, (await sql.query(HOME, [workspace ?? null])).rows);
  if (found?.any !== true) {
    return undefined;
  }
  if (workspace === undefined) {
    return "missing_workspace";
  }
  return found.elsewhere && !found.here ? "other_workspace" : undefined;
}

const REFUSED = {
  // An up-to-date database is what subject.initialize needs, so a hand edit is the way out.
  missing_workspace: () =>
    `The brand context becomes a note, and access.yaml doesn't say which workspace it belongs to. Add this line to access.yaml, commit it, and update the database again: workspaceId: ${newSubjectId()}`,
  other_workspace: () =>
    "The brand context becomes a note, and the database's notes and preferences belong to another workspace. Check that Dipper is set to this workspace's database and client repo. If its access.yaml lost its workspaceId, put the old one back from Git.",
};

/** A note's Markdown, as notes/document.ts reads it. Every version but the newest is for admins. */
function noteDocument({ text, ...fields }: BrandWords, newest: boolean): string {
  const delivery = newest ? { activation: "always" } : { audience: { admins: true } };
  return printDocument({ type: "note", ...fields, ...delivery }, text);
}

const NOTE = "INSERT INTO note (workspace, id, version) VALUES ($1, $2, $3)";
/** Everyone may open the workspace, as everyone could read the brand context. */
const SUBJECT = `INSERT INTO note_subject (workspace, note, kind, id, place)
  VALUES ($1, $2, 'workspace', $1, 0)`;
const REVISION = `INSERT INTO note_revision (workspace, note, id, person, email, at, base, body)
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)`;
/** Every publication needs an operation. This one names the version, and no audit row has it. */
const PUBLISHED = `INSERT INTO note_action
  (workspace, note, what, person, email, at, revision, operation)
  VALUES ($1, $2, 'published', $3, $4, $5, $6, $7)`;
const EVERY_VERSION = `SELECT version, text, document, person AS by, ${instant("at")} AS at
  FROM brand_context ORDER BY version`;

/** Who wrote a version nobody signed. */
const UNKNOWN = "unknown";

/**
 * Makes the brand context an ordinary published note about the workspace, each version one of its
 * revisions, with who wrote it and when. Rejects, so the update changes nothing, when it can't tell
 * whose it is or can't read a version. The change that runs this then drops the table, so erasing
 * the note leaves no other copy.
 */
export async function moveBrandToNote(tx: Queries, home: () => Promise<NoteHome>): Promise<void> {
  const versions = rowsOf(BrandRow, (await tx.query(EVERY_VERSION)).rows);
  if (versions.length === 0) {
    return;
  }
  const { workspace, personOf } = await home();
  const problem = await brandHomeProblem(tx, workspace);
  if (problem !== undefined) {
    throw new Error(REFUSED[problem]());
  }
  const note = newSubjectId();
  // Someone access.yaml doesn't list gets an ID nobody has, the same one for all they wrote.
  const authors = new Map<string, string>();
  await tx.query(NOTE, [workspace, note, versions.length]);
  await tx.query(SUBJECT, [workspace, note]);
  let base: string | null = null;
  for (const [index, { version, document, text, by, at }] of versions.entries()) {
    const email = by ?? UNKNOWN;
    const person = authors.get(email) ?? personOf(email) ?? newSubjectId();
    authors.set(email, person);
    const words = savedWords(version, document, text);
    const body = JSON.stringify({ document: noteDocument(words, index === versions.length - 1) });
    const revision = newSubjectId();
    await tx.query(REVISION, [workspace, note, revision, person, email, at, base, body]);
    const operation = `brand_context:${String(version)}`;
    await tx.query(PUBLISHED, [workspace, note, person, email, at, revision, operation]);
    base = revision;
  }
}

/** Says nothing of what a version holds, since whoever updates the database reads the error. */
function savedWords(version: number, document: string | null, text: string): BrandWords {
  try {
    return savedBrand(document, text);
  } catch {
    throw new Error(
      `Version ${String(version)} of the brand context can't be read, so it can't become a note.`,
    );
  }
}

/** The first version, from the file an older Dipper kept in the client repo (oldBrandContextFile). */
export async function copyOldBrandContext(tx: Queries, text: string | undefined): Promise<void> {
  if (text !== undefined) {
    await tx.query(
      `INSERT INTO brand_context (version, text, person, at) VALUES (1, $1, NULL, now())
       ON CONFLICT DO NOTHING`,
      [text],
    );
  }
}

/**
 * The text an older Dipper kept in the client repo's context.md. Only the database update copies it.
 * The file stays, so going back to that Dipper still finds it.
 */
export async function oldBrandContextFile(repoDir: string): Promise<string | undefined> {
  const text = await repoText(repoDir, "context.md");
  return text === undefined || text.trim() === "" ? undefined : text;
}

const BrandRow = Type.Object({
  version: Type.Integer(),
  text: Type.String(),
  document: Type.Union([Type.String(), Type.Null()]),
  /** Null for text copied from an older Dipper's file. */
  by: Type.Union([Type.String(), Type.Null()]),
  at: Type.String(),
});
