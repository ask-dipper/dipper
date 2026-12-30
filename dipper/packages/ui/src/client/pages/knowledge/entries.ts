// The words, filters and groups for what Dipper knows about the company
// (concept/interface.md#what-dipper-knows). The commands find the entries and have already left out
// what the person can't open.
import type { AppSummary, ContextItem, ContextKind, NoteView } from "@dipper/core/browser";
import {
  BookOpenIcon,
  CalendarIcon,
  CornerDownRightIcon,
  LightbulbIcon,
  UserRoundIcon,
  WholeWordIcon,
  type LucideIcon,
} from "lucide-react";
import type { ContextQuery } from "../../knowledge-api.ts";
import type { Clock } from "../../data/clock.ts";
import { memberLabel } from "../../data/member-label.ts";
import { nameOf } from "../../data/person.ts";
import { dayOf } from "../../data/when.ts";

export const KINDS: Readonly<
  Record<ContextKind, { readonly plural: string; readonly one: string; readonly icon: LucideIcon }>
> = {
  note: { plural: "Notes", one: "Note", icon: LightbulbIcon },
  instruction: { plural: "Instructions", one: "Instruction", icon: CornerDownRightIcon },
  event: { plural: "Events", one: "Event", icon: CalendarIcon },
  term: { plural: "Words", one: "Word", icon: WholeWordIcon },
  brand: { plural: "Brand context", one: "Brand context", icon: BookOpenIcon },
  // A preference is the person's own, so it is under About you and never in this list.
  preference: { plural: "Preferences", one: "Preference", icon: UserRoundIcon },
};

/** The kinds the company's list can hold. */
export const COMPANY_KINDS = ["note", "instruction", "event", "term", "brand"] as const;

/** When Dipper reads an entry: a few words for a row, and a sentence for the entry itself. */
export const USES: Readonly<
  Record<ContextItem["activation"], { readonly short: string; readonly long: string }>
> = {
  always: { short: "Always read", long: "Dipper reads this every time it answers." },
  automatic: {
    short: "Followed when it applies",
    long: "Dipper follows this by itself when the work is about the same thing.",
  },
  on_demand: {
    short: "Looked up when needed",
    long: "Dipper looks this up when a question is about it.",
  },
};

export const COMPANY = "The whole company";

type Subject = ContextItem["subjects"][number];

/** A subject as people call it: an app by its title, and a number by its own part of the name. */
export function subjectWords(
  { kind, name }: Pick<Subject, "kind" | "name">,
  apps: readonly AppSummary[],
): string {
  if (kind === "workspace") {
    return COMPANY;
  }
  if (name === undefined) {
    return "Something without a name";
  }
  if (kind === "member" || kind === "event") {
    return memberLabel(name);
  }
  return apps.find(({ id }) => id === name)?.title ?? name;
}

/** What an entry is about, in words. An event is about its own days, which stand elsewhere. */
export function aboutWords(
  { type, subjects }: Pick<ContextItem, "type" | "subjects">,
  apps: readonly AppSummary[],
): string {
  const about = subjects.filter(({ kind }) => type !== "event" || kind !== "event");
  return about.length === 0
    ? COMPANY
    : about.map((subject) => subjectWords(subject, apps)).join(", ");
}

/** The person's name in a list, or "You". */
export const writerOf = (email: string, me: string | null): string =>
  email.toLowerCase() === me?.toLowerCase() ? "You" : (nameOf(undefined, email) ?? email);

/** Who wrote it and when, such as "Priya, Nov 9". Without a person, where it came from. */
export function fromWords(
  { author, source, at }: Pick<ContextItem, "author" | "source" | "at">,
  me: string | null,
  clock: Clock,
): string {
  return [
    author === undefined ? source : writerOf(author, me),
    at === undefined ? "" : dayOf(at, clock.now, clock.timezone),
  ]
    .filter((part) => part !== "")
    .join(", ");
}

/** The days an entry is about, such as "Nov 24 to Dec 1". They are days, not moments. */
function daysWords(
  { from, to }: { readonly from?: string | undefined; readonly to?: string | undefined },
  { now }: Clock,
): string | undefined {
  const day = (at: string): string => dayOf(at, now, "UTC");
  if (from === undefined) {
    return to === undefined ? undefined : `Until ${day(to)}`;
  }
  if (to === undefined) {
    return `From ${day(from)}`;
  }
  return from === to ? day(from) : `${day(from)} to ${day(to)}`;
}

/** An event with one day is on it, where a note with only a first day is still open. */
export const whenWords = (item: ContextItem, clock: Clock): string | undefined =>
  item.type === "event"
    ? daysWords({ ...item, to: item.to ?? item.from }, clock)
    : daysWords(item, clock);

export interface Filters {
  /** A kind of entry, or what changed across all of them. */
  readonly kind: (typeof COMPANY_KINDS)[number] | "all" | "changes";
  readonly topic: string;
  readonly about: Subject | undefined;
  readonly by: string;
  readonly source: string;
  readonly use: ContextItem["activation"] | "";
  /** How many days back, or "" for any time. */
  readonly days: string;
}

export const NO_FILTERS: Filters = {
  kind: "all",
  topic: "",
  about: undefined,
  by: "",
  source: "",
  use: "",
  days: "",
};

export const isNarrowed = (filters: Filters): boolean =>
  Object.entries(filters).some(
    ([name, value]) => name !== "kind" && value !== "" && value !== undefined,
  ) || !["all", "changes"].includes(filters.kind);

/** A subject as one value a select can hold. */
export const subjectKey = ({ kind, id }: Pick<Subject, "kind" | "id">): string => `${kind}:${id}`;

const DAY_MS = 86_400_000;

/** The filters as the commands take them. */
export function queryOf(
  contains: string,
  { kind, topic, about, by, source, use, days }: Filters,
  now: Date,
): ContextQuery {
  return {
    ...(contains === "" ? {} : { contains }),
    ...(kind === "all" || kind === "changes" ? {} : { type: kind }),
    ...(topic === "" ? {} : { topic }),
    ...(about === undefined ? {} : { subject: { kind: about.kind, id: about.id } }),
    ...(by === "" ? {} : { author: by }),
    ...(source === "" ? {} : { source }),
    ...(use === "" ? {} : { activation: use }),
    ...(days === ""
      ? {}
      : { since: new Date(now.getTime() - Number(days) * DAY_MS).toISOString() }),
  };
}

export interface Group {
  readonly name: string;
  readonly items: readonly ContextItem[];
}

/**
 * Entries under their first topic, or else what they are about. Groups and the entries in them keep
 * the order the command gave, so another page adds to the list without moving what is there.
 */
export function groupsOf(
  items: readonly ContextItem[],
  topic: string,
  apps: readonly AppSummary[],
): readonly Group[] {
  const groups = new Map<string, ContextItem[]>();
  for (const item of items) {
    const name = topic === "" ? (item.topics[0] ?? aboutWords(item, apps)) : topic;
    groups.set(name, [...(groups.get(name) ?? []), item]);
  }
  return [...groups].map(([name, found]) => ({ name, items: found }));
}

/** The person's drafts that hold the words. They are the person's own, so no search covers them. */
export function draftsWith(drafts: readonly NoteView[], words: string): readonly NoteView[] {
  const wanted = words.trim().toLowerCase();
  return drafts.filter(({ title, text, topics = [], aliases = [] }) =>
    [title, text, ...topics, ...aliases].some((part) => part.toLowerCase().includes(wanted)),
  );
}
