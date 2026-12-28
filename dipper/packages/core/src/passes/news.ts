// Sends what a release added to people's Inboxes, once (concept/interface.md#first-steps-and-news).
import { createHash } from "node:crypto";
import { parseAccess } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { personKey } from "../access/person.ts";
import { todayIn } from "../dates/calendar.ts";
import { isFor, isNew, NEWS, pictureOf, type News } from "../home/steps.ts";
import type { InboxStore } from "../inbox/store.ts";
import type { ScheduleStores } from "./setting.ts";

/** Each person has a thread of their own. Its ID is in the page's address, so it holds no email. */
function threadId(news: string, person: string): string {
  return `news-${news}-${createHash("sha256").update(person).digest("hex").slice(0, 16)}`;
}

/** Gives a person the news. If they already have it, as after a pass cut short, it stays as it is. */
async function send(inbox: InboxStore, person: string, news: News, at: string): Promise<void> {
  const { title, about, label, ask, page } = news;
  const id = threadId(news.id, person);
  const offer = {
    label,
    ...(ask === undefined ? {} : { ask }),
    ...(page === undefined ? {} : { page }),
  };
  await inbox.save({
    ...{ id, source: "news", subject: title, starter: person, updatedAt: at, version: 1 },
    messages: [{ id, at, author: "Dipper", text: about, picture: pictureOf(news), offer }],
  });
}

/**
 * Sends the news this workspace hasn't had, and resolves with how many pieces that was. The first
 * look only notes what is there, so nobody's Inbox fills with a month of old news.
 */
export async function sendNews(
  { news, inbox }: Pick<ScheduleStores, "news" | "inbox">,
  {
    repoDir,
    timezone,
    now,
  }: { readonly repoDir: string; readonly timezone: string; readonly now: Date },
): Promise<number> {
  const sent = new Set(await news.list());
  if (sent.size === 0) {
    await news.add(NEWS.map(({ id }) => id));
    return 0;
  }
  const today = todayIn(timezone, now);
  const unsent = NEWS.filter((each) => !sent.has(each.id) && isNew(each, today));
  if (unsent.length === 0) {
    return 0;
  }
  const people = parseAccess(await readAccessFile(repoDir)).people.filter(
    ({ support }) => !support,
  );
  const at = now.toISOString();
  for (const each of unsent) {
    const readers = people.filter((person) => isFor(each, person));
    await Promise.all(readers.map(async ({ email }) => send(inbox, personKey(email), each, at)));
    await news.add([each.id]);
  }
  return unsent.length;
}
