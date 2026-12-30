// event.list, event.preview, event.publish, and event.remove (concept/business-context.md#events).
// Editors change events with no approval, like terms, since an event changes no number.
import Type, { type Static } from "typebox";
import { listGroups, parseAccess, policyNamesOf, type Person } from "../access/access.ts";
import { checkDelivery } from "../access/audience.ts";
import { readAccessFile } from "../access/file.ts";
import { currentViewer } from "../access/subjects.ts";
import { defineCommand, type Context } from "../command.ts";
import { modelGroups } from "../cube/request.ts";
import { todayIn } from "../dates/calendar.ts";
import { CommandError, required } from "../errors.ts";
import { eventDocument, wordsOf, type EventBody } from "../events/document.ts";
import { Event, EventDraft, EventType } from "../events/event.ts";
import { SubjectId } from "../repo/subject.ts";
import { Audience, type Delivery } from "../schema/document.ts";
import { strict } from "../strict.ts";
import {
  canSeeEvent,
  eventProblems,
  eventsBetween,
  readEvents,
  unknownGroups,
} from "../events/file.ts";
import { scopeProblems } from "../events/scope.ts";
import { eventViewOf, type EventRecord } from "../events/store.ts";
import { risksReplacingContacts } from "../surface.ts";

function guardEventContacts(
  surface: Context["surface"],
  current: EventRecord | undefined,
  body: EventBody,
): void {
  if (
    current?.body !== undefined &&
    current.body !== null &&
    risksReplacingContacts(surface, wordsOf(current.body), wordsOf(body))
  ) {
    throw new CommandError(
      "conflict",
      "Placeholders could replace contact details in the event. If you can see those details, read the full event with event.list and edit that copy. Otherwise, edit the event from the web app or CLI.",
    );
  }
}

export const eventList = defineCommand({
  name: "event.list",
  description:
    "Lists the brand's events that have a day between from and to, such as sales, launches, price changes, outages, and press, by start day. Say an event coincided with a change, never that it caused one.",
  input: Type.Object(
    {
      from: Type.Optional(
        Type.String({
          format: "date",
          description: "The first day to look at, such as 2026-11-01. Open when left out.",
        }),
      ),
      to: Type.Optional(
        Type.String({
          format: "date",
          description: "The last day to look at. Open when left out.",
        }),
      ),
      types: Type.Optional(Type.Array(EventType, { minItems: 1 })),
    },
    { additionalProperties: false },
  ),
  output: Type.Array(Event),
  effects: "read",
  mcp: "analyst",
  role: "viewer",
  run: async ({ from, to, types }, context) => ({
    result: await eventsBetween(context, { from, to }, types),
  }),
});

const Previewed = Type.Object({
  event: Event,
  replaces: Type.Union([Event, Type.Null()], {
    description: "The event with the same id that publishing would change, or null for a new one.",
  }),
});

const orNone = (says: string) =>
  Type.Optional(
    Type.Union([Audience, Type.Null()], {
      description: `${says} Only an admin sets it. Leave out to keep what the event has. null clears it.`,
    }),
  );

/** An event to save, where leaving out who it is for keeps what it has. */
const EventInput = Type.Object(
  {
    ...EventDraft.properties,
    audience: orNone(
      "Who may see the event, as well as being in its access groups. Anyone who matches one of these does.",
    ),
    alwaysFor: orNone(
      "Who is always given an event whose activation is always: everyone who may see it when null.",
    ),
  },
  strict,
);
type EventInput = Static<typeof EventInput>;

/** What the change says, or what the event has when it doesn't. null clears it. */
const saidOr = (said: Audience | null | undefined, kept: Audience | undefined) =>
  said === undefined ? kept : (said ?? undefined);

/** The draft with who it is for filled in from the event it changes, wherever it doesn't say. */
function settled(
  { activation: chosen, audience: seen, alwaysFor: given, ...draft }: EventInput,
  before: Delivery | undefined,
): EventDraft {
  const activation = chosen ?? before?.activation;
  const audience = saidOr(seen, before?.audience);
  const alwaysFor = saidOr(given, activation === "always" ? before?.alwaysFor : undefined);
  return {
    ...draft,
    ...(activation && { activation }),
    ...(audience && { audience }),
    ...(alwaysFor && { alwaysFor }),
  };
}

/**
 * The event to save, once the person may save it over the one they can see there. Throws for a
 * change to who it is for that isn't theirs to make, then for what `checkDraft` finds.
 */
async function checkedDraft(
  context: Context,
  input: EventInput,
  current: EventBody | Event | null | undefined,
): Promise<EventDraft> {
  const before = current ?? undefined;
  const draft = settled(input, before);
  const accessYaml = await readAccessFile(context.repoDir);
  checkDelivery(context.person, parseAccess(accessYaml), draft, before);
  await checkDraft(context, draft, listGroups(accessYaml));
  return draft;
}

export const eventPreview = defineCommand({
  name: "event.preview",
  description:
    "Checks an event and returns it as event.publish would save it, beside the event it would change, without saving it. Show it to the person before publishing.",
  input: EventInput,
  output: Previewed,
  effects: "read",
  role: "editor",
  mcp: "developer",
  run: async (input, context) => {
    const [viewer, events] = await Promise.all([currentViewer(context), readEvents(context)]);
    const current = replacedBy(viewer.person, input.id, events);
    const draft = await checkedDraft(viewer, input, current);
    const added = current?.added ?? {
      by: viewer.person.email,
      at: todayIn(context.timezone, context.now()),
    };
    return { result: { event: { ...draft, added }, replaces: current ?? null } };
  },
});

const EVENT_CHANGED =
  "The event changed. Read it again with event.list and pass its current revision.";

function targetEvent(
  person: Context["person"],
  records: readonly EventRecord[],
  slug: string,
  revision: string | undefined,
): EventRecord | undefined {
  const current = records.find((record) => record.slug === slug);
  if (current === undefined) {
    return undefined;
  }
  if (current.body !== null && !canSeeEvent(person, current.body)) {
    throw new CommandError("invalid_input", `The id ${slug} is taken. Choose another.`);
  }
  if (revision !== current.revision) {
    throw new CommandError("conflict", EVENT_CHANGED);
  }
  return current;
}

export const eventPublish = defineCommand({
  name: "event.publish",
  description:
    "Adds the event, or replaces the one with its id, and saves it in the database. Include the topics, aliases, and text it already has, or they go. Leaving out activation, audience, or alwaysFor keeps it. Check it with event.preview first.",
  input: EventInput,
  output: Event,
  effects: "write",
  mcp: "analyst",
  role: "editor",
  run: async (input, context) => {
    const store = required(context.events, "Events store is not available.");
    const [viewer, records] = await Promise.all([currentViewer(context), store.list()]);
    const { person, principalId } = viewer;
    const actor = { person: principalId ?? null, email: person.email.toLowerCase() };
    const current = targetEvent(person, records, input.id, input.revision);
    const {
      id: slug,
      revision: _revision,
      ...body
    } = await checkedDraft(viewer, input, current?.body);
    guardEventContacts(context.surface, current, body);
    const reporter = current?.reporter ?? {
      person: actor.person,
      email: actor.email,
      at: todayIn(context.timezone, context.now()),
    };
    const saved = await store.save({
      ...(current && { id: current.id, expectedRevision: current.revision }),
      slug,
      version: current?.version ?? 0,
      body,
      reporter,
      actor,
      operation: context.auditOperation?.() ?? null,
    });
    return { result: eventViewOf(required(saved, EVENT_CHANGED, "conflict")) };
  },
});

/**
 * Throws when the event has problems that its schema can't show: an unknown group, groups that
 * would hide it from the person, or a scope the model doesn't have, which asks Cube.
 */
async function checkDraft(
  context: Context,
  draft: EventDraft,
  groups: readonly string[],
): Promise<void> {
  const { id: _id, revision: _revision, ...body } = draft;
  const written = eventDocument(body);
  const problems = [
    ...eventProblems(draft),
    ...("problems" in written ? written.problems : []),
    ...unknownGroups([draft], groups),
    ...(canSeeEvent(context.person, draft)
      ? []
      : [
          "Include yourself in the audience and name at least one of your own groups in access, or you couldn't see the event.",
        ]),
    ...(await scopeProblems([draft], context.cube, viewerOf(context))),
  ];
  if (problems.length > 0) {
    throw new CommandError("invalid_input", problems.join(" "));
  }
}

/** The event a draft with this id would change. Throws for one the person can't see, without saying what it holds. */
function replacedBy(person: Person, id: string, events: readonly Event[]): Event | undefined {
  const current = events.find((event) => event.id === id);
  if (current !== undefined && !canSeeEvent(person, current)) {
    throw new CommandError("invalid_input", `The id ${id} is taken. Choose another.`);
  }
  return current;
}

function viewerOf(context: Context) {
  return {
    groups: policyNamesOf(context.person),
    timezone: context.timezone,
    signal: context.signal,
    modelGroups: async () => modelGroups(context.repoDir),
  };
}

/** An always-given event is in front of Dipper in everyone's chats, so only an admin takes one away. */
function checkMayRemove(person: Person, event: Delivery): void {
  if (event.activation === "always" && !person.admin) {
    throw new CommandError(
      "forbidden",
      "Dipper is always given this event, so only an admin can remove it.",
    );
  }
}

export const eventRemove = defineCommand({
  name: "event.remove",
  description: "Removes the event with this id from the database.",
  input: Type.Object(
    {
      id: EventDraft.properties.id,
      revision: Type.Optional(
        Type.String({
          ...SubjectId,
          description: "The revision returned by event.list.",
        }),
      ),
    },
    { additionalProperties: false },
  ),
  output: Event,
  effects: "write",
  mcp: "analyst",
  role: "editor",
  run: async ({ id: slug, revision }, context) => {
    const store = required(context.events, "Events store is not available.");
    const [{ person, principalId }, records] = await Promise.all([
      currentViewer(context),
      store.list(),
    ]);
    const current = records.find((record) => record.slug === slug);
    if (current === undefined || current.body === null || !canSeeEvent(person, current.body)) {
      throw new CommandError("not_found", `There is no event named ${slug}.`);
    }
    checkMayRemove(person, current.body);
    if (revision !== current.revision) {
      throw new CommandError("conflict", EVENT_CHANGED);
    }
    const actor = { person: principalId ?? null, email: person.email.toLowerCase() };
    const removed = await store.remove({
      id: current.id,
      slug: current.slug,
      version: current.version,
      expectedRevision: current.revision,
      reporter: current.reporter,
      actor,
      operation: context.auditOperation?.() ?? null,
    });
    if (removed === undefined) {
      throw new CommandError("conflict", EVENT_CHANGED);
    }
    return { result: eventViewOf(current) };
  },
});
