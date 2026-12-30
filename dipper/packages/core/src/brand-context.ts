// The brand context (concept/business-context.md#brand-context): a short text on who the brand is
// and how its team talks, which every agent reads at the start of every conversation. It holds no
// numbers Dipper can calculate, and stays short. The stack's Postgres keeps it, with every earlier
// version, so it has one home.
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import type { Person } from "./access/access.ts";
import { instant, rowsOf, type Queries, type Sql } from "./db/sql.ts";
import { maskContacts, seesContacts } from "./privacy/mask.ts";
import { repoText } from "./repo/files.ts";
import { DocumentFields } from "./schema/document.ts";
import { printDocument, readDocument } from "./markdown.ts";
import { strict } from "./strict.ts";

/** About the most words it should have, so it stays cheap to send with every turn. */
export const MAX_BRAND_WORDS = 1000;

/** What it is called where nobody named it. */
export const BRAND_TITLE = "Brand context";

const BrandHeader = Type.Object({ type: Type.Literal("brand"), ...DocumentFields }, strict);

/** The text, as publishing it takes it. */
export const BrandText = Type.String({ minLength: 1, pattern: "\\S" });

/** One version of the text. The newest is the one agents read. */
export const BrandVersion = Type.Object({
  ...DocumentFields,
  version: Type.Integer(),
  text: Type.String(),
  by: Type.Union([Type.String(), Type.Null()], {
    description: "Who published it, by email. Null for text copied from an older Dipper's file.",
  }),
  at: Type.String(),
});
export type BrandVersion = Static<typeof BrandVersion>;

type BrandWords = Pick<BrandVersion, "title" | "topics" | "aliases" | "text">;

/** A title, topics, or aliases left out stay as they were. An empty list clears them. */
interface BrandSave extends Partial<Omit<BrandWords, "text">> {
  readonly text: string;
  readonly by: string;
  /** The version it replaces, or 0 for the first. */
  readonly replaces: number;
}

export interface BrandContextStore {
  readonly latest: () => Promise<BrandVersion | undefined>;
  /** The newest versions first. */
  readonly history: (most: number) => Promise<BrandVersion[]>;
  /** False when someone published another version since. */
  readonly publish: (save: BrandSave) => Promise<boolean>;
}

export const BRAND_TABLES: string[] = [
  `CREATE TABLE IF NOT EXISTS brand_context (
    version integer PRIMARY KEY, text text NOT NULL, person text, at timestamptz NOT NULL
  )`,
];

/** Each version's Markdown. Null in versions from before, whose words are in `text`. */
export const BRAND_DOCUMENTS: string[] = [
  "ALTER TABLE brand_context ADD COLUMN IF NOT EXISTS document text",
];

const filled = (words: readonly string[] | undefined): string[] | undefined =>
  words === undefined || words.length === 0 ? undefined : [...words];

/** The new version's words, with what it leaves out kept from the one before. */
export function brandWords(
  { text, title, topics, aliases }: Partial<BrandWords> & { readonly text: string },
  before: BrandWords | undefined,
): BrandWords {
  const labels = {
    topics: filled(topics ?? before?.topics),
    aliases: filled(aliases ?? before?.aliases),
  };
  return {
    title: title ?? before?.title ?? BRAND_TITLE,
    ...(labels.topics && { topics: labels.topics }),
    ...(labels.aliases && { aliases: labels.aliases }),
    text,
  };
}

/** The version's Markdown. Throws when Dipper couldn't read it back. */
function brandDocument(save: BrandSave, before: BrandWords | undefined): string {
  const { text, ...fields } = brandWords(save, before);
  const written = printDocument({ type: "brand", ...fields }, text);
  savedBrand(written, "");
  return written;
}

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
  return Value.Check(BrandText, words) ? undefined : "blank_words";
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
  by: BrandVersion.properties.by,
  at: Type.String(),
});

const HISTORY = `SELECT version, text, document, person AS by, ${instant("at")} AS at
  FROM brand_context ORDER BY version DESC LIMIT $1`;
/** The document is the only copy of the text. The older column can't be null, so it is empty. */
const PUBLISH = `INSERT INTO brand_context (version, text, person, at, document)
  SELECT $1 + 1, '', $2, now(), $3
  WHERE $1 = (SELECT coalesce(max(version), 0) FROM brand_context)
  ON CONFLICT DO NOTHING RETURNING version`;

export function sqlBrandContext(sql: Sql): BrandContextStore {
  const history = async (most: number): Promise<BrandVersion[]> =>
    rowsOf(BrandRow, (await sql.query(HISTORY, [most])).rows).map(
      ({ document, text, ...version }) => ({ ...version, ...savedBrand(document, text) }),
    );
  return {
    history,
    latest: async () => (await history(1))[0],
    publish: async (save) => {
      // A version never changes, so what this one keeps from it is sure when it is still the newest.
      const before = (await history(1))[0];
      if ((before?.version ?? 0) !== save.replaces) {
        return false;
      }
      const values = [save.replaces, save.by, brandDocument(save, before)];
      return (await sql.query(PUBLISH, values)).rows.length > 0;
    },
  };
}

/** The versions in memory, for a Dipper with no database and for tests. */
export function memoryBrandContext(text?: string): BrandContextStore {
  const at = (): string => new Date().toISOString();
  const versions: BrandVersion[] =
    text === undefined ? [] : [{ version: 1, ...savedBrand(null, text), by: null, at: at() }];
  return {
    latest: async () => Promise.resolve(versions[0]),
    history: async (most) => Promise.resolve(versions.slice(0, most)),
    publish: async (save) => {
      const [before] = versions;
      if (save.replaces !== (before?.version ?? 0)) {
        return Promise.resolve(false);
      }
      const words = savedBrand(brandDocument(save, before), "");
      versions.unshift({ version: save.replaces + 1, ...words, by: save.by, at: at() });
      return Promise.resolve(true);
    },
  };
}

/** Only a known reader with the pii scope today sees contact details in a model's instructions. */
export async function brandContextForModel(
  {
    brandContext,
    person,
  }: { readonly brandContext?: BrandContextStore | undefined; readonly person: Person },
  knownReader = true,
): Promise<string | undefined> {
  const text = (await brandContext?.latest())?.text;
  return text === undefined || (knownReader && seesContacts(person.scopes))
    ? text
    : maskContacts(text);
}

/** A percentage, such as 40% or 12.5 percent. */
const PERCENT = /\b\d+(?:[.,]\d+)?\s?(?:%|percent\b|per cent\b)/giu;
/** An amount of money, such as $85, €1,200, 85 USD, or 3 million dollars. */
const AMOUNT =
  /(?:[$€£¥]\s?\d+(?:[,.]\d+)*(?:\s?[kKmMbB]\b)?)|(?:\b\d+(?:[,.]\d+)*\s?(?:million\s|thousand\s|billion\s)?(?:USD|EUR|GBP|CAD|AUD|dollars?|euros?|pounds?)\b)/gu;

/**
 * Warnings about the text: each percentage and amount of money it states, which go stale and
 * compete with queries, and a length well past MAX_BRAND_WORDS. None stops the text from being used.
 */
export function brandContextWarnings(text: string): string[] {
  const warnings: string[] = [];
  const percents = matches(text, PERCENT);
  if (percents.length > 0) {
    warnings.push(
      `It states ${list(percents)}. Percentages go stale and compete with queries, so leave numbers Dipper can calculate to its metrics.`,
    );
  }
  const amounts = matches(text, AMOUNT);
  if (amounts.length > 0) {
    warnings.push(
      `It states ${list(amounts)}. Amounts of money go stale and compete with queries, so leave numbers Dipper can calculate to its metrics.`,
    );
  }
  const words = wordCount(text);
  if (words > MAX_BRAND_WORDS) {
    warnings.push(
      `It has ${String(words)} words. Keep it to about ${String(MAX_BRAND_WORDS)}, since every agent reads it with every turn.`,
    );
  }
  return warnings;
}

function wordCount(text: string): number {
  return text.split(/\s+/u).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
}

function matches(text: string, pattern: RegExp): string[] {
  return [...new Set(Array.from(text.matchAll(pattern), (match) => match[0].trim()))];
}

function list(found: readonly string[]): string {
  return found.map((text) => `"${text}"`).join(", ");
}
