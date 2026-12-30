// Business events from the workspace's database (concept/business-context.md#events): what
// happened, or will happen, on which days. A person reads only the events their groups allow.
import Type from "typebox";
import { policyNamesOf, type Person } from "../access/access.ts";
import { matchesAudience } from "../access/audience.ts";
import type { Context } from "../command.ts";
import { checkYaml, withProblems, type Checked } from "../parse.ts";
import { checkRepoFile, repoText } from "../repo/files.ts";
import { endsBeforeStart, Event, type EventType } from "./event.ts";
import { strict } from "../strict.ts";
import { eventViewOf } from "./store.ts";

export const EVENTS_FILE = "events.yaml";

/** What an older Dipper's file could say: any title, and none of what documents added. */
const {
  topics: _topics,
  aliases: _aliases,
  text: _text,
  activation: _activation,
  audience: _audience,
  alwaysFor: _alwaysFor,
  ...OLD
} = Event.properties;
const EventsFile = Type.Array(
  Type.Object({ ...OLD, title: Type.String({ minLength: 1 }) }, strict),
);

/** Days to look between. A missing end leaves that side open. Both are YYYY-MM-DD. */
export interface DayRange {
  readonly from?: string | undefined;
  readonly to?: string | undefined;
}

/** All active events, including restricted ones, from the database. */
export async function readEvents(context: Pick<Context, "events">): Promise<Event[]> {
  return ((await context.events?.list()) ?? []).map(eventViewOf);
}

/**
 * The events an older Dipper kept in the client repo's events.yaml. Only the database update
 * copies them. The file stays, so going back to that Dipper still finds it.
 */
export async function oldEventsFile(repoDir: string): Promise<Event[] | undefined> {
  const checked = await checkRepoFile(repoDir, EVENTS_FILE, checkEvents);
  if (checked === undefined) {
    return undefined;
  }
  if ("problems" in checked) {
    throw new Error(`${EVENTS_FILE} has problems: ${checked.problems.join(" ")}`);
  }
  return checked.value;
}

/** Whether an older Dipper's events.yaml is still in the client repo. */
export async function hasOldEventsFile(repoDir: string): Promise<boolean> {
  return (await repoText(repoDir, EVENTS_FILE)) !== undefined;
}

/**
 * Parses an older Dipper's events.yaml: a list of events, each id used once, each range ending on
 * or after it starts, and each link an http or https address. An empty file has no events.
 */
function checkEvents(text: string): Checked<Event[]> {
  return withProblems(checkYaml(EventsFile, text, []), (events) => [
    ...repeatedIds(events),
    ...events.flatMap(eventProblems),
  ]);
}

/** Problems with one event that its schema can't show. */
export function eventProblems(event: Event | Omit<Event, "added">): string[] {
  const problems: string[] = [];
  if (endsBeforeStart(event)) {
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

/**
 * Whether the person is in both the event's groups and its audience. Older events may name scopes
 * as well as groups. One without `access` or `audience` is for everyone.
 */
export function canSeeEvent(person: Person, event: Pick<Event, "access" | "audience">): boolean {
  const groups = event.access?.groups;
  const holdsOne =
    groups === undefined || policyNamesOf(person).some((name) => groups.includes(name));
  return holdsOne && matchesAudience(person, event.audience);
}

/**
 * The events the caller's groups allow that have a day in the range, of the given types when
 * named, by start day then id. What event.list returns.
 */
export async function eventsBetween(
  context: Pick<Context, "person" | "events">,
  range: DayRange,
  types?: readonly EventType[],
): Promise<Event[]> {
  const events = ((await context.events?.list({ window: range })) ?? []).map(eventViewOf);
  return events
    .filter(
      (event) =>
        canSeeEvent(context.person, event) && (types === undefined || types.includes(event.type)),
    )
    .toSorted((a, b) => a.dates.start.localeCompare(b.dates.start) || a.id.localeCompare(b.id));
}
