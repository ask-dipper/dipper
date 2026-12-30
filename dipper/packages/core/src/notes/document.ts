// A note's words as the one Markdown document the store keeps: its title and days in the header,
// and its text below (concept/business-context.md#notes). What Dipper decides for itself, such as
// the author, the subjects and the evidence, is never in it.
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { DocumentFields } from "../schema/document.ts";
import { legacyTitle, printDocument, readDocument } from "../markdown.ts";
import { strict } from "../strict.ts";
import { Effective, type NoteView } from "./schema.ts";
import type { NoteBody, TitledBody } from "./store.ts";

export const NoteText = Type.String({
  minLength: 1,
  maxLength: 20_000,
  pattern: "\\S",
  description:
    "The whole text, in Markdown. One thing someone observed or decided, and why, usually in a sentence or two. Write separate notes for separate things. Who the brand is, what it sells and how its team talks is the brand context, which brand.publish changes, not a note. Correct a number or definition at its source instead.",
});

const Header = Type.Object(
  { type: Type.Literal("note"), ...DocumentFields, effective: Type.Optional(Effective) },
  strict,
);

// The effective days are indexed beside the document. Erasing the body clears them with it.
const Document = Type.Object(
  { document: Type.String(), effective: Type.Optional(Effective) },
  strict,
);
/** What was kept before notes had titles, and what erasing leaves. It is never rewritten. */
const Untitled = Type.Object({ text: Type.String(), effective: Type.Optional(Effective) }, strict);
export const StoredBody = Type.Union([Document, Untitled]);
export type StoredBody = Static<typeof StoredBody>;

export function readBody(stored: StoredBody): NoteBody {
  if (!("document" in stored)) {
    return stored;
  }
  const read = readDocument(Header, stored.document);
  if ("problems" in read) {
    throw new Error(`A stored note isn't a valid document: ${read.problems.join("; ")}`);
  }
  const { type: _note, ...fields } = read.value.header;
  return { ...fields, text: read.value.body };
}

/** The only thing a stack operator may learn from a stored note is a fixed issue code. */
export function noteProblem(stored: unknown): string | undefined {
  if (!Value.Check(StoredBody, stored)) {
    return "bad_shape";
  }
  let body: NoteBody;
  try {
    body = readBody(stored);
  } catch {
    return "unreadable_document";
  }
  return indexProblem(body, stored.effective) ?? textProblem(body);
}

function indexProblem(body: NoteBody, indexed: NoteBody["effective"]): string | undefined {
  if (indexed && (indexed.from !== body.effective?.from || indexed.to !== body.effective?.to)) {
    return "index_mismatch";
  }
  return undefined;
}

function textProblem(body: NoteBody): string | undefined {
  const blank = body.text.trim() === "";
  if (!Value.Check(NoteText, body.text)) {
    return blank ? "blank_words" : "too_long";
  }
  const { from, to } = body.effective ?? {};
  if (from !== undefined && to !== undefined && from > to) {
    return "end_before_start";
  }
  return body.title === undefined ? "title_derived" : undefined;
}

/** The document to store. It is read back first, so nothing is kept that can't be opened. */
export function writeBody({ text, ...fields }: TitledBody): StoredBody {
  const stored = {
    document: printDocument({ type: "note", ...fields }, text),
    ...(fields.effective && { effective: fields.effective }),
  };
  if (readBody(stored).text !== text) {
    throw new Error("A note's text changed on its way into a document.");
  }
  return stored;
}

/** Every word of a note its author chose, to check together for contact details. */
export const wordsOf = ({ title = "", topics = [], aliases = [], text }: NoteBody): string =>
  [title, ...topics, ...aliases, text].join("\n");

/**
 * The title to show. A note from before titles goes by its first line, masked before it is cut
 * short so half an address can't pass through. That name is never saved as the note's own.
 */
export function titleOf(
  { title, text }: NoteBody,
  mask: (value: string) => string,
): Pick<NoteView, "title" | "titleDerived"> {
  if (title !== undefined) {
    return { title };
  }
  return text === ""
    ? { title: "Erased note" }
    : { title: legacyTitle(mask(text), "Untitled note"), titleDerived: true };
}
