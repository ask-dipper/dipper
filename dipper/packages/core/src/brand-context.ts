// The brand context (concept/business-context.md#brand-context): a short text on who the brand is
// and how its team talks, which every agent reads at the start of every conversation. It holds no
// numbers Dipper can calculate, and stays short. The stack's Postgres keeps it, with every earlier
// version, so it has one home.
import Type, { type Static } from "typebox";
import type { Person } from "./access/access.ts";
import { instant, rowsOf, type Queries, type Sql } from "./db/sql.ts";
import { maskContacts, seesContacts } from "./privacy/mask.ts";
import { repoText } from "./repo/files.ts";

/** About the most words it should have, so it stays cheap to send with every turn. */
export const MAX_BRAND_WORDS = 1000;

/** One version of the text. The newest is the one agents read. */
export const BrandVersion = Type.Object({
  version: Type.Integer(),
  text: Type.String(),
  by: Type.Union([Type.String(), Type.Null()], {
    description: "Who published it, by email. Null for text copied from an older Dipper's file.",
  }),
  at: Type.String(),
});
export type BrandVersion = Static<typeof BrandVersion>;

interface BrandSave {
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

const HISTORY = `SELECT version, text, person AS by, ${instant("at")} AS at
  FROM brand_context ORDER BY version DESC LIMIT $1`;
const PUBLISH = `INSERT INTO brand_context (version, text, person, at)
  SELECT $1 + 1, $2, $3, now()
  WHERE $1 = (SELECT coalesce(max(version), 0) FROM brand_context)
  ON CONFLICT DO NOTHING RETURNING version`;

export function sqlBrandContext(sql: Sql): BrandContextStore {
  const history = async (most: number) =>
    rowsOf(BrandVersion, (await sql.query(HISTORY, [most])).rows);
  return {
    history,
    latest: async () => (await history(1))[0],
    publish: async ({ replaces, text, by }) =>
      (await sql.query(PUBLISH, [replaces, text, by])).rows.length > 0,
  };
}

/** The versions in memory, for a Dipper with no database and for tests. */
export function memoryBrandContext(text?: string): BrandContextStore {
  const at = (): string => new Date().toISOString();
  const versions: BrandVersion[] =
    text === undefined ? [] : [{ version: 1, text, by: null, at: at() }];
  return {
    latest: async () => Promise.resolve(versions[0]),
    history: async (most) => Promise.resolve(versions.slice(0, most)),
    publish: async ({ replaces, ...save }) => {
      if (replaces !== (versions[0]?.version ?? 0)) {
        return Promise.resolve(false);
      }
      versions.unshift({ version: replaces + 1, ...save, at: at() });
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
