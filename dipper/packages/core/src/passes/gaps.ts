// Tells developers what chat couldn't answer since the data is missing (concept/chat.md#feedback).
// The gap stays in the stack's review list, and each of the workspace's own developers, who can
// add what is missing, gets an Inbox item. It says how often it was asked for, and never who asked.
import { createHash } from "node:crypto";
import { developersIn } from "../access/developers.ts";
import type { InboxItem, InboxThread } from "../inbox/schema.ts";
import type { Gap } from "../feedback/feedback.ts";
import type { ScheduleStores } from "./setting.ts";

const DAYS = 90;
/** Only a gap this recent makes a new item, so an upgrade doesn't fill Inboxes with old ones. */
const NEW_DAYS = 7;
const DAY_MS = 86_400_000;

/** Words that only say something is missing, or what kind of thing, so two reports still match. */
const FILLER = new Set(
  "a an and any are available by cube data dimension doesn't exist exists field for has have in is isn't it lack lacks measure metric missing model no not of on or per that the there to was with".split(
    " ",
  ),
);

/** What a gap is about, the same for the same thing in other words or another order. */
function topicOf(missing: string): string {
  const all =
    missing
      .toLowerCase()
      .replaceAll("’", "'")
      .match(/[\p{L}\p{N}']+/gu) ?? [];
  const words = all
    .filter((word) => !FILLER.has(word))
    .map((word) => (word.length > 4 ? word.replace(/(?<!s)s$/u, "") : word));
  return [...new Set(words.length === 0 ? all : words)].toSorted().join(" ");
}

/** Each developer has an item of their own. Its ID is in the page's address, so it holds no email. */
function itemId(topic: string, person: string): string {
  return `gap-${createHash("sha256").update(`${person}\n${topic}`).digest("hex").slice(0, 32)}`;
}

function textOf(gaps: readonly Gap[]): string {
  const people = new Set(gaps.map(({ person }) => person)).size;
  const asked = `Asked for ${String(gaps.length)} times by ${people === 1 ? "1 person" : `${String(people)} people`} in the last ${String(DAYS)} days.`;
  return [
    "Someone asked chat a question that needs this, and Dipper found nothing for it in your data.",
    ...(gaps.length > 1 ? [asked] : []),
  ].join("\n\n");
}

/** A repeat changes only the count, so the item keeps its place, its subject and its ID. */
function threadOf(
  { id, person, text }: { readonly id: string; readonly person: string; readonly text: string },
  gap: Gap,
  old: InboxItem | undefined,
): InboxThread {
  const at = old?.updatedAt ?? gap.at;
  // The chat reads the item as data. The gap's words came from someone else's chat, so they never
  // become the developer's own message.
  const offer = {
    label: "Work out how to add it",
    ask: `Read ${id} in my Inbox. It names data people asked for that we don't have. Work out what adding it takes, and offer to do it.`,
  };
  return {
    ...{ id, source: "gap", subject: old?.subject ?? gap.missing, starter: person },
    ...{ updatedAt: at, version: (old?.version ?? 0) + 1 },
    messages: [{ id, at, author: "Dipper", text, offer }],
  };
}

const daysBefore = (now: Date, days: number): string =>
  new Date(now.getTime() - days * DAY_MS).toISOString();

/** Brings a developer's item up to date with the gaps on its topic. Resolves with whether it changed. */
async function send(
  inbox: ScheduleStores["inbox"],
  { topic, person }: { readonly topic: string; readonly person: string },
  { gaps, newest }: { readonly gaps: readonly Gap[]; readonly newest: Gap | undefined },
): Promise<boolean> {
  const id = itemId(topic, person);
  const old = await inbox.get(person, id);
  const text = textOf(gaps);
  if (newest === undefined || old?.messages[0]?.text === text) {
    return false;
  }
  // Only the first report is news. A repeat leaves the item read, or in Done, as it was. One that
  // loses to the developer marking the item is made at the next pass.
  return inbox.save(
    threadOf({ id, person, text }, newest, old),
    old === undefined ? undefined : { preserve: true },
  );
}

/**
 * Tells the workspace's developers of the gaps in the review list, and resolves with how many items
 * it sent or changed. It works from the list each time, so a pass cut short loses nothing.
 */
export async function sendGaps(
  { feedback, inbox }: Pick<ScheduleStores, "feedback" | "inbox">,
  { repoDir, now }: { readonly repoDir: string; readonly now: Date },
): Promise<number> {
  const { gaps } = await feedback.review(daysBefore(now, DAYS));
  if (gaps.length === 0) {
    return 0;
  }
  const developers = await developersIn(repoDir);
  const recent = Date.parse(daysBefore(now, NEW_DAYS));
  let changed = 0;
  for (const [topic, group] of Map.groupBy(gaps, ({ missing }) => topicOf(missing))) {
    const newest = group.findLast(({ at }) => Date.parse(at) >= recent);
    for (const person of developers) {
      changed += Number(await send(inbox, { topic, person }, { gaps: group, newest }));
    }
  }
  return changed;
}
