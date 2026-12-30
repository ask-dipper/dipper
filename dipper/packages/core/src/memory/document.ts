// A personal preference as one Markdown document: its category and title in the YAML header, and
// what the person prefers in the body (concept/business-context.md#personal-preferences). Whose it
// is never goes in the document. Dipper keeps that beside it.
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { DocumentFields } from "../schema/document.ts";
import { printDocument, readDocument } from "../markdown.ts";
import { strict } from "../strict.ts";

export const Category = Type.String({
  minLength: 1,
  maxLength: 80,
  pattern: "^[a-z0-9][a-z0-9._-]*$",
});
/** What a person prefers, as the commands that save one take it. */
export const PreferenceValue = Type.String({ minLength: 1, maxLength: 500, pattern: "\\S" });

const PreferenceHeader = Type.Object(
  {
    type: Type.Literal("preference"),
    ...DocumentFields,
    category: Type.String({ minLength: 1 }),
  },
  strict,
);

type Header = Static<typeof PreferenceHeader>;
export type PreferenceLabels = Partial<Omit<Header, "type" | "category">>;
export type PreferenceWords = Omit<Header, "type" | "category"> & { value: string };

/** What it is called where nobody named it, and for every one saved before they had titles. */
const defaultTitle = (category: string): string => `Preference: ${category}`;

const filled = (words: readonly string[] | undefined) =>
  words === undefined || words.length === 0 ? undefined : [...words];

/** The preference's Markdown. Throws when Dipper couldn't read it back. */
export function preferenceDocument(
  category: string,
  value: string,
  labels: PreferenceLabels = {},
): string {
  if (value.trim() === "") {
    throw new Error("A preference needs some words.");
  }
  const written = printDocument(
    {
      ...{ type: "preference", title: labels.title ?? defaultTitle(category), category },
      ...{ topics: filled(labels.topics), aliases: filled(labels.aliases) },
    },
    value,
  );
  savedPreference(written, category, "");
  return written;
}

/** A saved preference. One without a document is only its value. */
export function savedPreference(
  document: string | null,
  category: string,
  value: string,
): PreferenceWords {
  if (document === null) {
    return { title: defaultTitle(category), value };
  }
  const read = readDocument(PreferenceHeader, document);
  if ("problems" in read || read.value.header.category !== category) {
    // Says nothing of what it holds, which is private.
    throw new Error("A saved preference can't be read.");
  }
  const { type: _type, category: _category, ...fields } = read.value.header;
  return { ...fields, value: read.value.body };
}

/**
 * Why a saved preference can't be used, as a fixed code that says nothing of what it holds, which is
 * private. Undefined for one that is fine. Never throws.
 */
export function preferenceProblem(row: {
  readonly category: string;
  readonly value: string;
  readonly document: string | null;
}): string | undefined {
  if (!Value.Check(Category, row.category)) {
    return "bad_category";
  }
  let words = row.value;
  if (row.document !== null) {
    const read = readDocument(PreferenceHeader, row.document);
    if ("problems" in read || read.value.header.category !== row.category) {
      return "unreadable_document";
    }
    words = read.value.body;
  }
  if (words.trim() === "") {
    return "blank_words";
  }
  return Value.Check(PreferenceValue, words) ? undefined : "too_long";
}
