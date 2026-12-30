// Whether what a person wrote in separate private chats shows a lasting choice, such as asking for
// the channel split each time (concept/business-context.md#personal-preferences). It only ever
// proposes: the person's own answer in their Inbox is what saves a preference.
//
// Nothing gathers messages for this or supplies a judge yet. Reading messages for it needs each
// person's own yes, a provider approved for it, and rules for how long the evidence is kept. Until
// then it is run on made-up cases only.
import { fingerprintOf, type WorkflowOccurrence } from "../discovery/patterns.ts";
import type { Offer } from "../discovery/store.ts";
import { maskContacts } from "../privacy/mask.ts";
import { redacted } from "../privacy/redact.ts";

/** One thing the person wrote, with the human request and work it went with. */
export interface Said extends WorkflowOccurrence {
  readonly conversation: string;
  /** Its day in the workspace's time zone. */
  readonly day: string;
  /** The permanent ID of who wrote it. */
  readonly by: string;
  readonly trigger: "human" | "schedule" | "system" | "unknown";
  /** Whether anyone else has ever been in the chat. */
  readonly shared: boolean | undefined;
  readonly text: string;
}

interface Draft {
  readonly category: string;
  readonly value: string;
  /** The excerpts that show it, by their place in the list. */
  readonly indices: readonly number[];
}

/** Anything but a clear yes means no suggestion. */
type Verdict = "yes" | "no" | "unsure";

/** The approved AI that reads the excerpts. Each question is asked by itself. */
export interface IntentJudge {
  readonly draft: (excerpts: readonly string[]) => Promise<readonly Draft[]>;
  /** Whether the excerpts are requests with the same goal. */
  readonly sameGoal: (excerpts: readonly string[], draft: Draft) => Promise<Verdict>;
  /** Whether the person states a choice they'd make each time, and not a limit on one request. */
  readonly recurringChoice: (excerpts: readonly string[], draft: Draft) => Promise<Verdict>;
  /** Whether it is about a private matter, such as health, pay, beliefs or another person. */
  readonly sensitive: (excerpts: readonly string[], draft: Draft) => Promise<Verdict>;
}

/** What a server needs before it may look for choices at all. */
export interface IntentSource {
  readonly judge: IntentJudge;
  /** What the person wrote since the instant they agreed, and nothing earlier. */
  readonly said: (email: string, since: string) => Promise<readonly Said[]>;
}

export interface IntentGates {
  readonly person: string;
  /** When they agreed to have messages compared. Only what they write after it is read. */
  readonly agreedAt: string | null;
  /** Unset until a provider is approved for this. */
  readonly judge: IntentJudge | undefined;
  /** Categories they told Dipper never to learn, and those they already set. */
  readonly closed: ReadonlySet<string>;
  readonly now: string;
}

/** A choice shows in this many separate chats, on more than one day, before it is worth asking. */
const MIN_CHATS = 3;
const MIN_DAYS = 2;
const MAX_EXCERPTS = 40;
const MAX_LENGTH = 280;
const MAX_VALUE = 500;
const CATEGORY = /^[a-z0-9][a-z0-9._-]{0,79}$/u;

const plain = (text: string): string => text.replaceAll(/\s+/gu, " ").trim();
const masked = (text: string): string => plain(redacted(maskContacts(text)));
const excerptOf = (text: string): string => masked(text).slice(0, MAX_LENGTH);

/** The latest message of each task they asked for themselves, in a private chat, since their yes. */
function eligible(said: readonly Said[], person: string, agreedAt: string, now: string): Said[] {
  const start = Date.parse(agreedAt);
  const end = Date.parse(now);
  const own = said
    .filter(
      ({ by, trigger, shared, at, commands, text }) =>
        by === person &&
        trigger === "human" &&
        shared === false &&
        Date.parse(at) >= start &&
        Date.parse(at) <= end &&
        commands.length > 0 &&
        text.trim() !== "",
    )
    .toSorted((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return [...new Map(own.map((each) => [each.rootId, each])).values()].slice(-MAX_EXCERPTS);
}

const enough = (picked: readonly Said[]): boolean =>
  new Set(picked.map(({ conversation }) => conversation)).size >= MIN_CHATS &&
  new Set(picked.map(({ day }) => day)).size >= MIN_DAYS;

/** First use the same commands and subjects as repeated-work detection. A one-off request
 * stays out of the judge's input even if it came between three similar requests. */
function repeatedWork(own: readonly Said[]): Said[] {
  const groups = Map.groupBy(own, fingerprintOf);
  return [...groups.values()].filter(enough).flat();
}

const onePattern = (picked: readonly Said[]): boolean =>
  enough(picked) && new Set(picked.map(fingerprintOf)).size === 1;

/** Whether the draft is one that could be kept, and holds nothing that was masked. */
function wellFormed({ category, value }: Draft): boolean {
  return (
    CATEGORY.test(category) &&
    value.trim() !== "" &&
    value.length <= MAX_VALUE &&
    masked(value) === plain(value)
  );
}

async function convinced(
  judge: IntentJudge,
  excerpts: readonly string[],
  draft: Draft,
): Promise<boolean> {
  // The cheapest reason to stop comes first, and each later question is asked only after a pass.
  return (
    (await judge.sensitive(excerpts, draft)) === "no" &&
    (await judge.sameGoal(excerpts, draft)) === "yes" &&
    (await judge.recurringChoice(excerpts, draft)) === "yes"
  );
}

function offerOf(draft: Draft, picked: readonly Said[], now: string): Offer {
  const { category, value } = draft;
  return {
    // By category alone, so a declined choice isn't suggested again in other words.
    ...{ patternKey: `choice:${category}`, kind: "preference", detectedAt: now },
    dates: [...new Set(picked.map(({ day }) => day))].toSorted(),
    proposal: {
      ...{ source: "choice", count: picked.length, category, value: value.trim() },
      conversations: [...new Set(picked.map(({ conversation }) => conversation))],
    },
  };
}

async function offersFrom(
  judge: IntentJudge,
  own: readonly Said[],
  { closed, now }: IntentGates,
): Promise<Offer[]> {
  const offers = new Map<string, Offer>();
  for (const draft of await judge.draft(own.map(({ text }) => excerptOf(text)))) {
    const picked = [...new Set(draft.indices)].flatMap((index) => own[index] ?? []);
    const known = picked.length === draft.indices.length;
    const open = !closed.has(draft.category) && !offers.has(draft.category);
    if (!known || !open || !wellFormed(draft) || !onePattern(picked)) {
      continue;
    }
    const excerpts = picked.map(({ text }) => excerptOf(text));
    if (await convinced(judge, excerpts, draft)) {
      offers.set(draft.category, offerOf(draft, picked, now));
    }
  }
  return [...offers.values()];
}

/**
 * The lasting choices worth asking the person about. None without their yes, without an approved
 * judge, on any doubt, or when the judge fails, which `report` is told of without any words.
 */
export async function proposePreferences(
  said: readonly Said[],
  gates: IntentGates,
  report: (error: unknown) => void,
): Promise<Offer[]> {
  const { person, agreedAt, judge } = gates;
  if (agreedAt === null || judge === undefined) {
    return [];
  }
  const own = repeatedWork(eligible(said, person, agreedAt, gates.now));
  if (own.length === 0) {
    return [];
  }
  try {
    return await offersFrom(judge, own, gates);
  } catch {
    // A provider error may quote the input.
    report(new Error("Couldn't check for a recurring preference."));
    return [];
  }
}
