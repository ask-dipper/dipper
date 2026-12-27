// How context.assemble writes what it found, and how much of it (concept/business-context.md#assembled-context).
// Everything here was written by people, so each item sits in a labeled block it can't end, as
// other untrusted text does, with its lines quoted so none can pass for another item's label.
import { escapeAttribute, escapeClosingTag } from "../chat/closing-tag.ts";
import { type Event, lastDay } from "../events/event.ts";
import type { NoteView } from "../notes/schema.ts";
import type { Term } from "../terms/term.ts";

const BRIEF_WORDS = 1000;
const BRIEF_CHARACTERS = 8000;
const LABEL_CHARACTERS = 120;

interface Limit {
  readonly items: number;
  readonly characters: number;
}

/** How much one answer holds. */
export interface Size {
  readonly terms: Limit;
  readonly events: Limit;
  readonly notes: Limit;
  /** The most evidence shown with one note. note.get shows the rest. */
  readonly evidence: number;
  readonly subjects: number;
  readonly leftOut: number;
  /** The most characters in the whole reply, as JSON, apart from the brief. */
  readonly reply: number;
}

export const SIZES = {
  /** Small enough for an AI model to read before it answers. */
  short: {
    terms: { items: 5, characters: 1500 },
    events: { items: 8, characters: 2000 },
    notes: { items: 8, characters: 8000 },
    evidence: 3,
    subjects: 20,
    leftOut: 10,
    reply: 16_000,
  },
  /** Notes may be 20,000 characters, so one always fits with a correction as long. */
  full: {
    terms: { items: 10, characters: 6000 },
    events: { items: 20, characters: 8000 },
    notes: { items: 20, characters: 42_000 },
    evidence: 5,
    subjects: 50,
    leftOut: 20,
    reply: 80_000,
  },
} as const satisfies Readonly<Record<string, Size>>;

const quoted = (text: string): string =>
  text
    .split(/\r\n|[\n\r\u2028\u2029]/u)
    .map((line) => `> ${line}`)
    .join("\n");

/** A short label on one line. Mask the text first: a cut can leave half a contact. */
export function labelOf(text: string): string {
  const line = Array.from(text.replaceAll(/\s+/gu, " ").trim());
  return line.length > LABEL_CHARACTERS
    ? `${line.slice(0, LABEL_CHARACTERS).join("")}…`
    : line.join("");
}

function block(
  tag: string,
  attributes: Readonly<Record<string, string | undefined>>,
  body: string,
): string {
  const labels = Object.entries(attributes).map(([name, value]) =>
    value === undefined ? "" : ` ${name}="${escapeAttribute(value.replaceAll(/\s+/gu, " "))}"`,
  );
  return `<${tag}${labels.join("")}>\n${quoted(escapeClosingTag(body, tag))}\n</${tag}>`;
}

/** The brief, cut after its last whole word that fits. The text is already masked. */
export function briefText(brief: string): { readonly text: string; readonly shortened: boolean } {
  const whole = brief.trim();
  const words = [...whole.matchAll(/\S+/gu)];
  const last = words
    .slice(0, BRIEF_WORDS)
    .findLast(({ index, 0: word }) => index + word.length <= BRIEF_CHARACTERS);
  const end = last === undefined ? 0 : last.index + last[0].length;
  const shortened = end < whole.length;
  return {
    text: block(
      "brand-brief",
      { source: "context.md", ...(shortened && { shortened: "context.get has the rest" }) },
      whole.slice(0, end),
    ),
    shortened,
  };
}

export const termText = ({ id, title, aliases = [], description }: Term): string =>
  block("business-term", { id }, `${[title, ...aliases].join(", ")}\n${description}`);

export function eventText(event: Event): string {
  const { id, type, title, dates, scope = {}, link, added } = event;
  const end = lastDay(event);
  const scopes = Object.entries(scope).map(([name, values]) => `${name}: ${values.join(", ")}`);
  const days = end === dates.start ? dates.start : `${dates.start} to ${end}`;
  const lines = [
    title,
    scopes.length === 0 ? "Applies to the whole brand" : `Applies to ${scopes.join("; ")}`,
    ...(link === undefined ? [] : [link]),
  ];
  return block(
    "event",
    { id, type, days, "added-by": added.by, added: added.at },
    lines.join("\n"),
  );
}

function evidenceText(
  { id, evidence = [], evidenceLabels }: NoteView,
  past: boolean,
  most: number,
): string[] {
  if (evidence.length === 0) {
    return [];
  }
  const lines = evidence.slice(0, most).map((link, at) => {
    const exact = `${link.kind} ${link.id}${"revision" in link ? ` revision ${link.revision}` : ""}`;
    const label = evidenceLabels?.[at];
    const changed = !past && "changed" in link ? ", changed since it was cited" : "";
    return `${link.relation}: ${label === undefined ? exact : `${labelOf(label)} (${exact}${changed})`}`;
  });
  const more = evidence.length > most ? ["More evidence: note.get shows it."] : [];
  return [block("note-evidence", { note: id }, [...lines, ...more].join("\n"))];
}

function daysOf({ from, to }: NonNullable<NoteView["effective"]>): string {
  const sides = [from === undefined ? [] : `from ${from}`, to === undefined ? [] : `to ${to}`];
  return sides.flat().join(" ");
}

/** One note. With `past`, what it is about and cites go by ID, since names are only today's. */
export function noteText(note: NoteView, past: boolean, mostEvidence: number): string {
  const {
    id,
    revision,
    author,
    publishedAt,
    subjects,
    effective,
    corrects,
    correctedBy,
    supersededBy,
  } = note;
  const about = subjects.map(({ kind, id: subject, name }) =>
    kind === name ? kind : `${kind} ${past ? subject : name}`,
  );
  const attributes = {
    id,
    revision,
    author,
    published: publishedAt,
    about: about.join(", "),
    days: effective && daysOf(effective),
    corrects:
      corrects &&
      `note ${corrects.id} revision ${corrects.revision}${corrects.newer ? ", which has a newer version" : ""}`,
    "replaced-by": supersededBy && `note ${supersededBy.id}, so this one no longer holds`,
    "corrected-by": correctedBy?.map((each) => `note ${each.id}`).join(", "),
  };
  return [block("note", attributes, note.text), ...evidenceText(note, past, mostEvidence)].join(
    "\n",
  );
}

/** How much a note's own words take in the text. */
export const noteSize = (text: string): number => quoted(text).length;

/**
 * Takes each group whole, in order, while it fits. A group that doesn't fit is left out whole and
 * smaller ones after it can still be taken, so one long item doesn't cost the rest.
 */
export function fit<T>(
  groups: readonly (readonly T[])[],
  size: (item: T) => number,
  { items, characters }: Limit,
): { readonly taken: (readonly T[])[]; readonly cut: T[] } {
  const taken: (readonly T[])[] = [];
  const cut: T[] = [];
  let used = 0;
  for (const group of groups) {
    const adds = group.reduce((total, item) => total + size(item), 0);
    if (taken.flat().length + group.length <= items && used + adds <= characters) {
      taken.push(group);
      used += adds;
    } else {
      cut.push(...group);
    }
  }
  return { taken, cut };
}
