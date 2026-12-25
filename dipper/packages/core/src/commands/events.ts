// event.list, event.preview, event.publish, and event.remove (concept/business-context.md#events).
// Editors change events with no approval, like terms, since an event changes no number. Each
// change commits like a publish.
import Type from "typebox";
import { listGroups, policyNamesOf } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { defineCommand, type Context } from "../command.ts";
import { modelGroups } from "../cube/request.ts";
import { todayIn } from "../dates/calendar.ts";
import { CommandError } from "../errors.ts";
import { Event, EventDraft, EventType } from "../events/event.ts";
import { itemsToChange } from "../repo/files.ts";
import { dropEvent, putEvent } from "../events/edit.ts";
import {
  canSeeEvent,
  checkEvents,
  EVENTS_FILE,
  eventProblems,
  eventsBetween,
  readEvents,
  unknownGroups,
} from "../events/file.ts";
import { scopeProblems } from "../events/scope.ts";
import { changeRepoFile, removeById, type Removal } from "../model/change-repo.ts";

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
    return { result: place(context, draft, await readEvents(context.repoDir)) };
  },
});

export const eventPublish = defineCommand({
  name: "event.publish",
  description:
    "Adds the event, or changes the one with its id, in events.yaml, and commits the change as the person. Check it with event.preview first.",
  input: EventDraft,
  output: Event,
  effects: "write",
  mcp: "analyst",
  role: "editor",
  run: async (draft, context) => {
    // Cube answers before the repo is locked, so a slow Cube holds up no one else's change.
    await checkDraft(context, draft);
    return {
      result: await changeRepoFile(context, EVENTS_FILE, (before) => {
        const { event, replaces } = place(context, draft, eventsIn(before));
        const verb = replaces === null ? "Add" : "Change";
        return {
          text: putEvent(before, event),
          message: `${verb} event "${event.title}"`,
          result: event,
        };
      }),
    };
  },
});

/**
 * The file's events. Throws when it has problems, which a change mustn't build on. The problems
 * can name events the person can't see, so only dipper validate lists them.
 */
function eventsIn(text: string | undefined): Event[] {
  return itemsToChange(EVENTS_FILE, text, checkEvents);
}

const EVENT_REMOVAL: Removal<Event> = {
  file: EVENTS_FILE,
  kind: "event",
  itemsIn: eventsIn,
  drop: dropEvent,
  visible: canSeeEvent,
};

/**
 * Throws when the event has problems that its file can't show: an unknown group, groups that
 * would hide it from the person, or a scope the model doesn't have, which asks Cube.
 */
async function checkDraft(context: Context, draft: EventDraft): Promise<void> {
  const problems = [
    ...eventProblems(draft),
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
 * The event as it would be saved among the file's events, and the one with its id it would
 * replace. A change keeps who added the event. Throws when that id is an event the person can't
 * see, without saying what it holds.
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
  description:
    "Removes the event with this id from events.yaml, and commits the change as the person.",
  input: Type.Object({ id: EventDraft.properties.id }, { additionalProperties: false }),
  output: Event,
  effects: "write",
  mcp: "analyst",
  role: "editor",
  run: async ({ id }, context) => ({ result: await removeById(context, id, EVENT_REMOVAL) }),
});
