// event.list, event.preview, event.publish, and event.remove (concept/business-context.md#events).
// Editors change events with no approval, like terms, since an event changes no number.
import Type from "typebox";
import { listGroups, policyNamesOf } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { currentViewer } from "../access/subjects.ts";
import { defineCommand, type Context } from "../command.ts";
import { modelGroups } from "../cube/request.ts";
import { todayIn } from "../dates/calendar.ts";
import { CommandError, required } from "../errors.ts";
import { eventDocument, wordsOf, type EventBody } from "../events/document.ts";
import { Event, EventDraft, EventType } from "../events/event.ts";
import { SubjectId } from "../repo/subject.ts";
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

export const eventPreview = defineCommand({
  name: "event.preview",
  description:
    "Checks an event and returns it as event.publish would save it, beside the event it would change, without saving it. Show it to the person before publishing.",
  input: EventDraft,
  output: Previewed,
  effects: "read",
  role: "editor",
  mcp: "developer",
  run: async (draft, context) => {
    await checkDraft(context, draft);
    return { result: place(context, draft, await readEvents(context)) };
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
    "Adds the event, or replaces the one with its id, and saves it in the database. Include the topics, aliases, and text it already has, or they go. Check it with event.preview first.",
  input: EventDraft,
  output: Event,
  effects: "write",
  mcp: "analyst",
  role: "editor",
  run: async (draft, context) => {
    await checkDraft(context, draft);
    const store = required(context.events, "Events store is not available.");
    const [{ person, principalId }, records] = await Promise.all([
      currentViewer(context),
      store.list(),
    ]);
    const actor = { person: principalId ?? null, email: person.email.toLowerCase() };
    const { id: slug, revision, ...body } = draft;
    const current = targetEvent(person, records, slug, revision);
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
async function checkDraft(context: Context, draft: EventDraft): Promise<void> {
  const { id: _id, revision: _revision, ...body } = draft;
  const written = eventDocument(body);
  const problems = [
    ...eventProblems(draft),
    ...("problems" in written ? written.problems : []),
    ...unknownGroups([draft], await groupsIn(context.repoDir)),
    ...(canSeeEvent(context.person, draft)
      ? []
      : ["Name at least one of your own groups in access, or you couldn't see the event."]),
    ...(await scopeProblems([draft], context.cube, viewerOf(context))),
  ];
  if (problems.length > 0) {
    throw new CommandError("invalid_input", problems.join(" "));
  }
}

/**
 * The event as it would be saved, and the one with its id it would replace. A change keeps who
 * added the event. Throws when that id is an event the person can't see, without saying what it
 * holds.
 */
function place(
  context: Context,
  draft: EventDraft,
  events: readonly Event[],
): { event: Event; replaces: Event | null } {
  const current = events.find((event) => event.id === draft.id);
  if (current !== undefined && !canSeeEvent(context.person, current)) {
    throw new CommandError("invalid_input", `The id ${draft.id} is taken. Choose another.`);
  }
  const added = current?.added ?? {
    by: context.person.email,
    at: todayIn(context.timezone, context.now()),
  };
  return { event: { ...draft, added }, replaces: current ?? null };
}

async function groupsIn(repoDir: string): Promise<string[]> {
  return listGroups(await readAccessFile(repoDir));
}

function viewerOf(context: Context) {
  return {
    groups: policyNamesOf(context.person),
    timezone: context.timezone,
    signal: context.signal,
    modelGroups: async () => modelGroups(context.repoDir),
  };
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
