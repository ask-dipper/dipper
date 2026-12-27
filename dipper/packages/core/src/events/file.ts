// Events from the client repo's events.yaml (concept/business-context.md#events): what happened,
// or will happen, on which days. A person reads only the events their groups allow.
import Type from "typebox";
import { checkedAccess, policyNamesOf, type Person } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import type { Context } from "../command.ts";
import { Event, lastDay, type EventType } from "./event.ts";
import { eventViewOf, type EventRecord } from "./store.ts";
import { checkRepoFile, itemsOf } from "../repo/files.ts";
import { checkYaml, withProblems, type Checked } from "../parse.ts";

export const EVENTS_FILE = "events.yaml";

const EventsFile = Type.Array(Event);

/** Days to look between. A missing end leaves that side open. Both are YYYY-MM-DD. */
export interface DayRange {
  readonly from?: string | undefined;
  readonly to?: string | undefined;
}

/**
 * All events, including restricted ones, from the database once imported or the file until then.
 * Don't list file problems here: they can name events the caller can't see.
 */
export async function readEvents(context: Pick<Context, "repoDir" | "events">): Promise<Event[]> {
  const db = await dbEventsFor(context);
  if (db !== undefined) {
    return db.records.map(eventViewOf);
  }
  return itemsOf(
    await checkEventsFile(context.repoDir),
    () => `${EVENTS_FILE} has problems, so Dipper can't read its events. Run workspace.validate.`,
  );
}

/** Reads and checks events.yaml. Undefined when the repo has none. */
export async function checkEventsFile(repoDir: string): Promise<Checked<Event[]> | undefined> {
  return checkRepoFile(repoDir, EVENTS_FILE, checkEvents);
}

/**
 * Parses events.yaml's text: a list of events, each id used once, each range ending on or after
 * it starts, and each link an http or https address. An empty file has no events.
 */
export function checkEvents(text: string): Checked<Event[]> {
  return withProblems(checkYaml(EventsFile, text, []), (events) => [
    ...repeatedIds(events),
    ...events.flatMap(eventProblems),
  ]);
}

/** Problems with one event that its schema can't show. */
export function eventProblems(event: Event | Omit<Event, "added">): string[] {
  const problems: string[] = [];
  if (lastDay(event) < event.dates.start) {
    problems.push(`The event ${event.id} ends before it starts.`);
  }
  return problems;
}

/** Problems for each group an event names that access.yaml doesn't have. */
export function unknownGroups(
  events: readonly Pick<Event, "id" | "access">[],
  groups: readonly string[],
): string[] {
  return events.flatMap((event) =>
    (event.access?.groups ?? [])
      .filter((group) => !groups.includes(group))
      .map(
        (group) =>
          `The event ${event.id} names the group ${group}, which access.yaml doesn't have.`,
      ),
  );
}

function repeatedIds(events: readonly Event[]): string[] {
  const counts = Map.groupBy(events, (event) => event.id);
  return [...counts]
    .filter(([, same]) => same.length > 1)
    .map(([id]) => `More than one event has the id ${id}. Give each its own.`);
}

/** Older events may name scopes as well as groups. One without `access` is for everyone. */
export function canSeeEvent(person: Person, event: Pick<Event, "access">): boolean {
  const groups = event.access?.groups;
  return groups === undefined || policyNamesOf(person).some((name) => groups.includes(name));
}

/** Whether the event has a day in the range. */
export function overlaps(event: Pick<Event, "dates">, range: DayRange): boolean {
  return (
    (range.to === undefined || event.dates.start <= range.to) &&
    (range.from === undefined || lastDay(event) >= range.from)
  );
}

/** Returns the DB event store and workspace ID when events have moved to the database. */
export async function dbEventsFor(
  context: Pick<Context, "repoDir" | "events">,
): Promise<{ readonly workspace: string; readonly records: readonly EventRecord[] } | undefined> {
  if (context.events === undefined) {
    return undefined;
  }
  const { workspaceId } = checkedAccess(await readAccessFile(context.repoDir)).file;
  if (workspaceId === undefined) {
    return undefined;
  }
  if ((await context.events.authority(workspaceId, "events")) === undefined) {
    return undefined;
  }
  return { workspace: workspaceId, records: await context.events.list(workspaceId) };
}

/**
 * The events the caller's groups allow that have a day in the range, of the given types when
 * named, by start day then id. What event.list returns.
 */
export async function eventsBetween(
  context: Pick<Context, "person" | "repoDir" | "events">,
  range: DayRange,
  types?: readonly EventType[],
): Promise<Event[]> {
  const events = await readEvents(context);
  return events
    .filter(
      (event) =>
        canSeeEvent(context.person, event) &&
        overlaps(event, range) &&
        (types === undefined || types.includes(event.type)),
    )
    .toSorted((a, b) => a.dates.start.localeCompare(b.dates.start) || a.id.localeCompare(b.id));
}
