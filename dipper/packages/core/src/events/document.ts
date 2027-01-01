// An event as one Markdown document: its fields in the YAML header, and anything more to say in
// the body (concept/business-context.md#events). Who it is for and whether it is always given are
// fields too. Its ID, revision, people, and `access` groups are never in the document. Dipper keeps
// them beside it.
import { strict } from "../strict.ts";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import type { Checked } from "../parse.ts";
import { DeliveryFields, DocumentFields, Title } from "../schema/document.ts";
import { legacyTitle, printDocument, readDocument } from "../markdown.ts";
import { EventDraft, EventType } from "./event.ts";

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
