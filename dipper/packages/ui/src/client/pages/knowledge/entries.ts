// What Dipper knows about the company, as one list of entries (concept/interface.md#what-dipper-knows).
// Each comes from its own command, which has already left out what the person can't open.
import type {
  AppSummary,
  Event,
  NoteView,
  SkillSummary,
  SubjectRef,
  Term,
} from "@dipper/core/browser";
import { daysBetween, todayIn } from "@dipper/core/browser";
import type { Level } from "@dipper/wording";
import {
  BookOpenIcon,
  CalendarIcon,
  CornerDownRightIcon,
  HistoryIcon,
  LightbulbIcon,
  WholeWordIcon,
  type LucideIcon,
} from "lucide-react";
import type { Api } from "../../api.ts";
import type { Change } from "../../knowledge-api.ts";
import { doneText } from "../../chat/steps.ts";
import { orNone, settle, type Load } from "../../data/load.ts";
import { memberLabel } from "../../data/member-label.ts";
import { nameOf } from "../../data/person.ts";
import { dayOf } from "../../data/when.ts";

export type Kind = "note" | "instruction" | "event" | "word" | "brand" | "change";

export const KINDS: Readonly<
  Record<Kind, { readonly plural: string; readonly one: string; readonly icon: LucideIcon }>
> = {
  note: { plural: "Notes", one: "Note", icon: LightbulbIcon },
  instruction: { plural: "Instructions", one: "Instruction", icon: CornerDownRightIcon },
  event: { plural: "Events", one: "Event", icon: CalendarIcon },
  word: { plural: "Words", one: "Word", icon: WholeWordIcon },
  brand: { plural: "Brand context", one: "Brand context", icon: BookOpenIcon },
  change: { plural: "Changes", one: "Change", icon: HistoryIcon },
};
const EVERYONE: readonly Kind[] = ["note", "instruction", "event", "word", "brand"];

/** The kinds of entry the person has a filter for. */
export const kindsFor = (builder: boolean): readonly Kind[] =>
  builder ? [...EVERYONE, "change"] : EVERYONE;

interface Shown {
  readonly key: string;
  readonly text: string;
  readonly about: string;
  /** Who or what it came from, in words. */
  readonly by?: string | undefined;
  /** The day or time it was written, for sorting and filtering. */
  readonly at?: string | undefined;
}

export type Entry = Shown &
  (
    | { readonly kind: "note"; readonly raw: NoteView }
    | { readonly kind: "instruction"; readonly raw: SkillSummary }
    | { readonly kind: "event"; readonly raw: Event }
    | { readonly kind: "word"; readonly raw: Term }
    | { readonly kind: "brand"; readonly raw: { readonly text: string } }
    | { readonly kind: "change"; readonly raw: Change }
  );

export type EntriesApi = Pick<
  Api,
  | "listNotes"
  | "listTerms"
  | "listEvents"
  | "listSkills"
  | "listApps"
  | "getSubjectName"
  | "getBrandContext"
  | "listChanges"
>;

const COMPANY = "The whole company";

/** A subject as people call it: an app by its title, and a number by its own part of the name. */
function subjectWords(
  { kind, name }: { readonly kind: string; readonly name: string },
  apps: readonly AppSummary[],
): string {
  if (kind === "workspace") {
    return COMPANY;
  }
  if (kind === "member") {
    return memberLabel(name);
  }
  return apps.find(({ id }) => id === name)?.title ?? name;
}

/** The person's name in a list, or "You". */
export const writerOf = (email: string, me: string | null): string =>
  email.toLowerCase() === me?.toLowerCase() ? "You" : (nameOf(undefined, email) ?? email);

function noteEntry(raw: NoteView, me: string | null, apps: readonly AppSummary[]): Entry {
  return {
    kind: "note",
    key: `note:${raw.id}:${raw.revision}`,
    text: raw.text,
    about: raw.subjects.map((subject) => subjectWords(subject, apps)).join(", "),
    by: writerOf(raw.author, me),
    at: raw.publishedAt ?? raw.recordedAt,
    raw,
  };
}

/** The days an event covers, such as "Nov 24 to Dec 1". */
function daysOf({ dates: { start, end } }: Event, now: Date): string {
  const first = dayOf(start, now, "UTC");
  return end === undefined || end === start ? first : `${first} to ${dayOf(end, now, "UTC")}`;
}

function eventEntry(raw: Event, me: string | null, now: Date): Entry {
  const { by, at } = raw.updated ?? raw.added;
  return {
    kind: "event",
    key: `event:${raw.id}`,
    text: raw.title,
    about: daysOf(raw, now),
    by: writerOf(by, me),
    at,
    raw,
  };
}

const wordEntry = (raw: Term): Entry => ({
  kind: "word",
  key: `word:${raw.id}`,
  text: `${raw.title}: ${raw.description}`,
  about: COMPANY,
  raw,
});

/**
 * An instruction Dipper follows by itself, or nothing for one about something the person can't
 * open. The rest of the skills are ones someone picks, so they aren't here.
 */
async function instructionEntry(
  api: Pick<EntriesApi, "getSubjectName">,
  raw: SkillSummary,
  apps: readonly AppSummary[],
): Promise<Entry[]> {
  const subjects: readonly SubjectRef[] = raw.applies?.subjects ?? [];
  const names = await Promise.all(
    subjects.map(async (subject) => {
      const name = await orNone(api.getSubjectName(subject));
      return name === undefined ? undefined : subjectWords({ kind: subject.kind, name }, apps);
    }),
  );
  return names.includes(undefined)
    ? []
    : [
        {
          kind: "instruction",
          key: `instruction:${raw.name}`,
          text: raw.description,
          about: names.length === 0 ? COMPANY : names.join(", "),
          raw,
        },
      ];
}

const changeEntry = (raw: Change, me: string | null, level: Level): Entry => ({
  kind: "change",
  key: `change:${raw.operation}`,
  text: doneText(raw.command, level),
  about: raw.outcome === "done" ? "Done" : "Didn’t finish",
  by: writerOf(raw.person, me),
  at: raw.at,
  raw,
});

export interface Known {
  readonly entries: readonly Entry[];
  /** Why the notes aren't here, such as on a Dipper with no sign-in. */
  readonly notesProblem: string | undefined;
}

const valueOf = <T>(load: Load<readonly T[]>): readonly T[] =>
  load.state === "loaded" ? load.value : [];

/** Newest first. What has no date of its own comes last. */
const newestFirst = (a: Entry, b: Entry): number => (b.at ?? "").localeCompare(a.at ?? "");

export async function readKnown(
  api: EntriesApi,
  {
    me,
    builder,
    now,
    level,
  }: {
    readonly me: string | null;
    readonly builder: boolean;
    readonly now: Date;
    readonly level: Level;
  },
): Promise<Known> {
  const [notes, drafts, terms, events, skills, apps, brand, changes] = await Promise.all([
    settle(api.listNotes("published")),
    orNone(api.listNotes("mine")),
    api.listTerms(),
    api.listEvents({}),
    api.listSkills(),
    api.listApps(),
    api.getBrandContext(),
    builder ? orNone(api.listChanges()) : undefined,
  ]);
  const instructions = await Promise.all(
    skills
      .filter(({ activation }) => activation === "automatic")
      .map(async (skill) => instructionEntry(api, skill, apps)),
  );
  // The file can hold comments for whoever edits it, which aren't part of what it says.
  const brandText = (brand ?? "").replaceAll(/<!--[\s\S]*?-->/g, "").trim();
  const entries: Entry[] = [
    ...(drafts ?? []).map((note) => noteEntry(note, me, apps)),
    ...valueOf(notes).map((note) => noteEntry(note, me, apps)),
    ...instructions.flat(),
    ...events.map((event) => eventEntry(event, me, now)),
    ...terms.map(wordEntry),
    ...(changes ?? []).map((change) => changeEntry(change, me, level)),
  ];
  const brandEntry: Entry[] =
    brandText === ""
      ? []
      : [
          {
            kind: "brand",
            key: "brand",
            text: brandText,
            about: COMPANY,
            raw: { text: brandText },
          },
        ];
  return {
    entries: [...entries.toSorted(newestFirst), ...brandEntry],
    notesProblem: notes.state === "failed" ? notes.message : undefined,
  };
}

export interface Filters {
  readonly words: string;
  readonly kind: Kind | "all";
  readonly about: string;
  readonly by: string;
  /** How many days back, or "" for any time. */
  readonly days: string;
}

export const NO_FILTERS: Filters = { words: "", kind: "all", about: "", by: "", days: "" };

function recent(at: string | undefined, days: string, now: Date): boolean {
  if (days === "") {
    return true;
  }
  return at !== undefined && daysBetween(at.slice(0, 10), todayIn("UTC", now)) <= Number(days);
}

/** Whether people write the entry in Markdown. An event's or a word's text is plain. */
export const isMarkdown = ({ kind }: Entry): boolean => kind === "note" || kind === "brand";

/** A note the person wrote and hasn't shared. */
export const isDraft = (entry: Entry): boolean =>
  entry.kind === "note" && entry.raw.state === "draft";

/**
 * With no kind picked, the list is what Dipper goes by: no log of changes, which would bury the
 * rest, and no drafts, such as one the person chose not to save for everyone.
 */
const ofKind = (entry: Entry, kind: Filters["kind"]): boolean =>
  kind === "all" ? entry.kind !== "change" && !isDraft(entry) : entry.kind === kind;

export function matching(
  entries: readonly Entry[],
  { words, kind, about, by, days }: Filters,
  now: Date,
): readonly Entry[] {
  const wanted = words.trim().toLowerCase();
  return entries.filter(
    (entry) =>
      ofKind(entry, kind) &&
      (about === "" || entry.about === about) &&
      (by === "" || entry.by === by) &&
      recent(entry.at, days, now) &&
      `${entry.text} ${entry.about} ${entry.by ?? ""}`.toLowerCase().includes(wanted),
  );
}
