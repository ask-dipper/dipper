// What events.yaml holds and event.list returns, as schemas with no Node modules, so browser code
// can parse them too (concept/business-context.md#events). file.ts reads the file.
import { strict } from "../strict.ts";
import Type, { type Static } from "typebox";
import { Day } from "../dates/calendar.ts";
import { SubjectId } from "../repo/subject.ts";
import { DeliveryFields, DocumentFields } from "../schema/document.ts";

export const EventType = Type.Enum(
  ["promotion", "launch", "price_change", "outage", "press", "other"],
  { description: "The kind of event, which sets its marker on charts." },
);
export type EventType = Static<typeof EventType>;

export const EventId = Type.String({
  pattern: "^[a-z0-9]+(-[a-z0-9]+)*$",
  description: "Lowercase letters and digits joined by hyphens, such as bfcm-2026.",
});

export const EventDates = Type.Object(
  {
    start: Day,
    end: Type.Optional(
      Type.String({
        format: "date",
        description: "The last day of a range, such as 2026-12-01. Leave out for one day.",
      }),
    ),
  },
  { ...strict, description: "Days in the client's time zone. Future dates are allowed." },
);
export type EventDates = Static<typeof EventDates>;

/** What an editor writes. Dipper adds `added`. */
export const EventDraft = Type.Object(
  {
    id: EventId,
    type: EventType,
    ...DocumentFields,
    ...DeliveryFields,
    dates: EventDates,
    scope: Type.Optional(
      Type.Record(Type.String(), Type.Array(Type.String({ minLength: 1 }), { minItems: 1 }), {
        description:
          "Shared dimensions and the values the event applies to, such as { sales_channel: [web] }. Leave out for the whole brand.",
      }),
    ),
    link: Type.Optional(
      Type.String({
        pattern: "^https?://[^\\s/]+",
        description: "An http or https page about it.",
      }),
    ),
    text: Type.Optional(
      Type.String({
        minLength: 1,
        maxLength: 20_000,
        pattern: "\\S",
        description: "Anything more to say about it, in Markdown. Most events need none.",
      }),
    ),
    access: Type.Optional(
      Type.Object(
        { groups: Type.Array(Type.String({ minLength: 1 }), { minItems: 1 }) },
        { ...strict, description: "The groups that see the event. Leave out for everyone." },
      ),
    ),
    revision: Type.Optional(
      Type.String({
        ...SubjectId,
        description:
          "Required when changing an event stored in the database: the revision returned by event.list.",
      }),
    ),
  },
  strict,
);
export type EventDraft = Static<typeof EventDraft>;

const EventAdded = Type.Object(
  { by: Type.String({ minLength: 1 }), at: Day },
  { ...strict, description: "Who reported the event and on which day. Dipper sets it." },
);

const EventUpdated = Type.Object(
  { by: Type.String({ minLength: 1 }), at: Type.String() },
  { ...strict, description: "Who last changed the event in the database, and when." },
);

export const Event = Type.Object(
  {
    ...EventDraft.properties,
    added: EventAdded,
    subjectId: Type.Optional(
      Type.String({
        ...SubjectId,
        description: "The event's permanent subject ID when stored in the database.",
      }),
    ),
    updated: Type.Optional(EventUpdated),
  },
  strict,
);
export type Event = Static<typeof Event>;

/** The last day of an event: its end, or its start for a single day. */
export function lastDay(event: { readonly dates: EventDates }): string {
  return event.dates.end ?? event.dates.start;
}

export const endsBeforeStart = (event: { readonly dates: EventDates }): boolean =>
  lastDay(event) < event.dates.start;
