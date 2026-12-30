// An event as one Markdown document: its fields in the YAML header, and anything more to say in
// the body (concept/business-context.md#events). Who it is for and whether it is always given are
// fields too. Its ID, revision, people, and `access` groups are never in the document. Dipper keeps
// them beside it.
import { strict } from "../strict.ts";
import Type, { type Static, type TSchema } from "typebox";
import { Value } from "typebox/value";
import type { Checked } from "../parse.ts";
import { DeliveryFields, DocumentFields, Title, type Delivery } from "../schema/document.ts";
import { legacyTitle, printDocument, readDocument } from "../markdown.ts";
import { Day } from "../dates/calendar.ts";
import { endsBeforeStart, EventDraft, EventId, EventType } from "./event.ts";

const { dates, scope, link, access, text } = EventDraft.properties;

const EventHeader = Type.Object(
  {
    ...{ type: Type.Literal("event"), ...DocumentFields, ...DeliveryFields },
    ...{ eventType: EventType, dates, scope, link },
  },
  strict,
);

export const EventBody = Type.Object(
  { type: EventType, ...DocumentFields, ...DeliveryFields, dates, scope, link, access, text },
  strict,
);
export type EventBody = Static<typeof EventBody>;

/** All of an event from before documents, as the revision's `body` column holds it. */
const OldEvent = Type.Object(
  { type: EventType, title: Type.String({ minLength: 1 }), dates, scope, link, access },
  strict,
);
/** Who may see the event and the days indexed for the calendar. Older documents have no index. */
const BesideDocument = Type.Object({ access, dates: Type.Optional(dates) }, strict);
export const EventColumn = Type.Union([OldEvent, BesideDocument]);
export type EventColumn = Static<typeof EventColumn>;

const filled = (words: readonly string[] | undefined) =>
  words === undefined || words.length === 0 ? undefined : [...words];

/** The event's Markdown, or what keeps Dipper from reading it back. */
export function eventDocument(event: EventBody): Checked<string> {
  const { title, type: eventType, topics, aliases, text: body = "" } = event;
  const written = printDocument(
    {
      ...{ type: "event", title, eventType, dates: event.dates, scope: event.scope },
      ...{ link: event.link, topics: filled(topics), aliases: filled(aliases) },
      ...{ activation: event.activation, audience: event.audience, alwaysFor: event.alwaysFor },
    },
    body,
  );
  const read = readDocument(EventHeader, written);
  return "problems" in read ? read : { value: written };
}

/** The event's Markdown, for a store to save. */
export function eventToSave(event: EventBody): string {
  const written = eventDocument(event);
  if ("problems" in written) {
    throw new Error(`The event can't be saved: ${written.problems.join(" ")}`);
  }
  return written.value;
}

export const besideDocument = ({ access: groups, dates: days }: EventBody): EventColumn => ({
  dates: days,
  ...(groups && { access: groups }),
});

/** Whether an older event's title had to change to fit on one line, so its people can check it. */
export const isTitleDerived = (document: string | null, column: EventColumn): boolean =>
  document === null && "title" in column && !Value.Check(Title, column.title);

/** A saved revision. One without a document is from before events had them. */
export function savedEvent(document: string | null, column: EventColumn, slug: string): EventBody {
  if (document === null) {
    if (!("title" in column)) {
      throw new Error(`The saved event ${slug} has no document.`);
    }
    return { ...column, title: oneLine(column.title, slug) };
  }
  const read = readDocument(EventHeader, document);
  if ("problems" in read) {
    throw new Error(`The saved event ${slug} can't be read: ${read.problems.join(" ")}`);
  }
  const { header, body } = read.value;
  const { type: _type, eventType, ...fields } = header;
  return {
    ...{ ...fields, type: eventType },
    ...(column.access && { access: column.access }),
    ...(body !== "" && { text: body }),
  };
}

/** An older title as it was, unless it wouldn't fit on one line now. */
function oneLine(title: string, slug: string): string {
  const line = title.replaceAll(/\s+/gu, " ").trim();
  return [title, line].find((words) => Value.Check(Title, words)) ?? legacyTitle(line, slug);
}

/** Every word of an event its author chose, to check together for contact details. */
export const wordsOf = (event: Omit<EventBody, "type" | "dates" | "access">): string =>
  [
    ...[event.title, ...(event.topics ?? []), ...(event.aliases ?? []), event.link ?? ""],
    ...[...Object.values(event.scope ?? {}).flat(), event.text ?? ""],
  ].join("\n");

/** What a store hands back for a new revision: the same as reading it later. */
export const asSaved = (event: EventBody, slug: string): EventBody =>
  savedEvent(eventToSave(event), besideDocument(event), slug);

/** What a saved event breaks, by the kind of rule and never by what the event says. */
function shapeProblem(schema: TSchema, value: unknown): string | undefined {
  if (Value.Check(schema, value)) {
    return undefined;
  }
  const broken = new Set(Value.Errors(schema, value).map(({ keyword }) => keyword));
  const only = (keyword: "format" | "minLength") => broken.size === 1 && broken.has(keyword);
  if (only("format")) {
    return "bad_date";
  }
  return only("minLength") ? "blank_words" : "bad_shape";
}

const isBlank = (words: string): boolean => words.trim() === "";

function indexProblem(event: EventBody, indexed: EventColumn["dates"]): string | undefined {
  if (indexed && (indexed.start !== event.dates.start || indexed.end !== event.dates.end)) {
    return "index_mismatch";
  }
  return undefined;
}

/** Every group an event names: those its access lists, and those it is for or always given to. */
const groupsNamedBy = ({
  access: named,
  audience,
  alwaysFor,
}: Delivery & Pick<EventBody, "access">): string[] => [
  ...[...(named?.groups ?? []), ...(audience?.groups ?? []), ...(alwaysFor?.groups ?? [])],
];

/** What is wrong with an event whose fields all have the right shape. */
function wordsProblem(
  event: EventBody,
  column: EventColumn,
  groups: readonly string[],
): string | undefined {
  const mismatch = indexProblem(event, column.dates);
  if (mismatch !== undefined) {
    return mismatch;
  }
  if (endsBeforeStart(event)) {
    return "end_before_start";
  }
  if (event.text !== undefined && !Value.Check(text, event.text)) {
    return isBlank(event.text) ? "blank_words" : "too_long";
  }
  if (
    Object.entries(event.scope ?? {})
      .flat(2)
      .some(isBlank)
  ) {
    return "blank_words";
  }
  return groupsNamedBy(event).some((group) => !groups.includes(group))
    ? "unknown_group"
    : undefined;
}

/**
 * Why a saved event can't be used or needs someone to look at it, as a fixed code that says nothing
 * of what it holds. Undefined for one that is fine. Never throws. `groups` are the names an event
 * may be limited to. A removal has no body, so don't check one.
 */
export function eventProblem(
  row: {
    readonly slug: string;
    readonly body: unknown;
    readonly document: string | null;
    readonly reported_at: string;
  },
  groups: readonly string[],
): string | undefined {
  const { slug, body: column, document } = row;
  if (!Value.Check(EventId, slug)) {
    return "bad_id";
  }
  if (!Value.Check(EventColumn, column) || (document === null) !== "title" in column) {
    return shapeProblem(document === null ? OldEvent : BesideDocument, column);
  }
  if (document !== null && "problems" in readDocument(EventHeader, document)) {
    return "unreadable_document";
  }
  if (!Value.Check(Day, row.reported_at)) {
    return "bad_date";
  }
  const event = savedEvent(document, column, slug);
  return (
    wordsProblem(event, column, groups) ??
    (isTitleDerived(document, column) ? "title_derived" : undefined)
  );
}
