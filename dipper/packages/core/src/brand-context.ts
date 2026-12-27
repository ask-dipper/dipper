// The brand context file, context.md (concept/business-context.md#brand-context): a short note
// on who the brand is and how its team talks, which every agent reads at the start of every
// conversation. It holds no numbers Dipper can calculate, and stays short.
import type { Person } from "./access/access.ts";
import { maskContacts, seesContacts } from "./privacy/mask.ts";
import { repoText } from "./repo/files.ts";

export const CONTEXT_FILE = "context.md";

/** About the most words the file should have, so it stays cheap to send with every turn. */
export const MAX_BRIEF_WORDS = 1000;

/** A percentage, such as 40% or 12.5 percent. */
const PERCENT = /\b\d+(?:[.,]\d+)?\s?(?:%|percent\b|per cent\b)/giu;
/** An amount of money, such as $85, €1,200, 85 USD, or 3 million dollars. */
const AMOUNT =
  /(?:[$€£¥]\s?\d+(?:[,.]\d+)*(?:\s?[kKmMbB]\b)?)|(?:\b\d+(?:[,.]\d+)*\s?(?:million\s|thousand\s|billion\s)?(?:USD|EUR|GBP|CAD|AUD|dollars?|euros?|pounds?)\b)/gu;

/** The file's text, or undefined when the repo has none or it is blank. */
export async function readBrandContext(repoDir: string): Promise<string | undefined> {
  const text = await repoText(repoDir, CONTEXT_FILE);
  return text === undefined || text.trim() === "" ? undefined : text;
}

/** Only a known reader with current pii access may see contacts in model instructions. */
export async function readBrandContextForModel(
  repoDir: string,
  person: Person | undefined,
): Promise<string | undefined> {
  return briefForModel(await readBrandContext(repoDir), person);
}

/** The same contact rules apply to a file and to a brief made from workspace notes. */
export function briefForModel(
  text: string | undefined,
  person: Person | undefined,
): string | undefined {
  return text === undefined || seesContacts(person?.scopes) ? text : maskContacts(text);
}

/**
 * Warnings about the text: each percentage and amount of money it states, which go stale and
 * compete with queries, and a length well past MAX_WORDS. None stops the file from being used.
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
  const words = briefWords(text);
  if (words > MAX_BRIEF_WORDS) {
    warnings.push(
      `It has ${String(words)} words. Keep it to about ${String(MAX_BRIEF_WORDS)}, since every agent reads it with every turn.`,
    );
  }
  return warnings;
}

export function briefWords(text: string): number {
  return text.split(/\s+/u).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
}

function matches(text: string, pattern: RegExp): string[] {
  return [...new Set(Array.from(text.matchAll(pattern), (match) => match[0].trim()))];
}

function list(found: readonly string[]): string {
  return found.map((text) => `"${text}"`).join(", ");
}
