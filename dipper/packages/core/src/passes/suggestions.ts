// Sends each person who said yes a suggestion about the work they repeat, privately and once
// (concept/business-context.md#repeated-work). It looks after they finish more work, never because
// someone opened a page, and it never sets anything up.
import { checkedAccess } from "../access/access.ts";
import { proposePreferences } from "../ai-calls/preference-intent.ts";
import { readAccessFile } from "../access/file.ts";
import { personKey } from "../access/person.ts";
import type { Context } from "../command.ts";
import { looking, findRepeated, standingOf, type Looking } from "../inbox/repeated-work.ts";
import { hasEligibleWork, settledBefore } from "../discovery/patterns.ts";
import { isOpen, type Consenting, type Offer, type StoredSuggestion } from "../discovery/store.ts";
import { deliverSuggestion, suggestionThread } from "../inbox/suggestion.ts";
import type { InboxRow } from "../inbox/schema.ts";
import type { InboxStore } from "../inbox/store.ts";
import { ownerContext } from "./owner.ts";
import type { Setting } from "./setting.ts";

const DAY_MS = 86_400_000;

interface Turn {
  readonly now: () => Date;
  readonly signal: AbortSignal | undefined;
  readonly report: (error: unknown) => void;
}

/**
 * Whether the person finished work since the last look, or it was a day ago, when access, routines
 * and age may have made a suggestion out of date.
 */
async function isDue(
  context: Context,
  { person, decidedAt, lookedAt }: Consenting,
  now: Date,
): Promise<boolean> {
  if (lookedAt === null || lookedAt < decidedAt) {
    return true;
  }
  if (now.getTime() - Date.parse(lookedAt) >= DAY_MS) {
    return true;
  }
  const { email } = context.person;
  const done = settledBefore(now);
  const events =
    (await context.usage?.recentActivity?.(email, settledBefore(new Date(lookedAt)), person)) ?? [];
  return hasEligibleWork(
    events.filter(({ at }) => at < done),
    person,
  );
}

interface Delivering {
  readonly inbox: InboxStore;
  readonly at: Looking;
  readonly now: string;
}

interface Tidied {
  /** The patterns kept, whether answered or not. */
  readonly known: ReadonlySet<string>;
  /** The items still waiting for an answer. */
  readonly waiting: readonly InboxRow[];
}

/** Takes back what can't be shown any more. */
async function tidy({ inbox, at }: Delivering, items: readonly InboxRow[]): Promise<Tidied> {
  const { store, workspace, person, email, rows } = at;
  const gone: StoredSuggestion[] = [];
  const kept = new Map<string, StoredSuggestion>();
  for (const row of rows) {
    if (isOpen(row) && (await standingOf(row, at)).state === "gone") {
      gone.push(row);
    } else {
      kept.set(suggestionThread(person, row.patternKey), row);
    }
  }
  await store.withdraw(
    workspace,
    person,
    gone.map(({ patternKey }) => patternKey),
  );
  const orphans = items.filter(({ id }) => !kept.has(id)).map(({ id }) => id);
  await inbox.withdraw(email, orphans);
  return {
    known: new Set([...kept.values()].map(({ patternKey }) => patternKey)),
    waiting: items.filter(({ id }) => {
      const row = kept.get(id);
      return row !== undefined && isOpen(row);
    }),
  };
}

/** An offer, and the instant of the yes it was found under. */
interface Under {
  readonly offer: Offer;
  readonly consentedAt: string;
}

/** The lasting choices in what they wrote. None without their own yes to that, or a judge for it. */
async function choicesOf(setting: Setting, at: Looking, turn: Turn, now: Date): Promise<Under[]> {
  const { intent } = setting.services;
  const { store, workspace, person, email, memory } = at;
  const consentedAt = at.messages ? await store.messageConsent(workspace, person) : null;
  if (intent === undefined || memory === undefined || consentedAt === null) {
    return [];
  }
  const closed = new Set(
    [...memory.preferences, ...memory.blockedCategories].map(({ category }) => category),
  );
  const said = await intent.said(email, consentedAt);
  const gates = { person, agreedAt: consentedAt, judge: intent.judge, closed };
  const offers = await proposePreferences(said, { ...gates, now: now.toISOString() }, turn.report);
  return offers.map((offer) => ({ offer, consentedAt }));
}

/** Offers what is found under the person's yes. One taken back meanwhile keeps and sends nothing. */
async function send(
  { inbox, at, now }: Delivering,
  found: readonly Under[],
  { known, waiting }: Tidied,
): Promise<number> {
  const { store, workspace, person, email } = at;
  // One at a time: another waits until this one is answered or put away.
  let room = !waiting.some(({ done }) => !done);
  let sent = 0;
  for (const { offer, consentedAt } of found) {
    if (!known.has(offer.patternKey) && !room) {
      continue;
    }
    const kept = await store.offer(workspace, person, offer, consentedAt);
    if (kept === undefined || !isOpen(kept)) {
      continue;
    }
    if (await deliverSuggestion(inbox, { person, email }, kept, now)) {
      sent++;
    }
    room = false;
  }
  return sent;
}

/** Takes back an item whose consent was withdrawn as it was being sent. */
async function settle({ inbox, at }: Delivering): Promise<void> {
  const { store, workspace, person, email } = at;
  const rows = await store.suggestions(workspace, person);
  const kept = new Set(rows.map(({ patternKey }) => suggestionThread(person, patternKey)));
  const items = (await inbox.list(email)).filter(
    ({ id, source }) => source === "suggestion" && !kept.has(id),
  );
  if (items.length > 0) {
    await inbox.withdraw(
      email,
      items.map(({ id }) => id),
    );
  }
}

/** Looks for what one person repeats, and says how many suggestions they were sent. */
async function suggestTo(
  setting: Setting,
  who: Consenting & { readonly email: string },
  turn: Turn,
  now: Date,
): Promise<number> {
  const { config, stores, services } = setting;
  const owner = await ownerContext(config, who.email, {
    stores,
    connections: services.connections,
    mcp: services.mcp,
  });
  if (owner === undefined || !(await isDue(owner, who, now))) {
    return 0;
  }
  const agent = await services.agent?.();
  const context: Context = {
    ...owner,
    now: () => now,
    quickWriter: agent?.quickWriter,
    aiCatalog: agent?.aiCatalog ?? owner.aiCatalog,
    conversations: agent?.conversations,
  };
  const at = await looking(context);
  const delivering = { inbox: stores.inbox, at, now: now.toISOString() };
  const items = (await stores.inbox.list(at.email)).filter(({ source }) => source === "suggestion");
  const tidied = await tidy(delivering, items);
  const { agreedAt } = at;
  if (agreedAt === undefined) {
    return 0;
  }
  const patterns = await findRepeated(context, at, { settledBefore: settledBefore(now) });
  const found = [
    ...patterns.map(({ offer }) => ({ offer, consentedAt: agreedAt })),
    ...(await choicesOf(setting, at, turn, now)),
  ];
  const sent = await send(delivering, found, tidied);
  await settle(delivering);
  await at.store.looked(at.workspace, at.person, now.toISOString());
  return sent;
}

export async function sendSuggestions(setting: Setting, turn: Turn): Promise<number> {
  const { discovery } = setting.stores;
  const { file } = checkedAccess(await readAccessFile(setting.config.repoDir));
  const { workspaceId, people } = file;
  if (discovery === undefined || workspaceId === undefined) {
    return 0;
  }
  const emails = new Map(
    people.filter(({ support }) => support !== true).map(({ id, email }) => [id, personKey(email)]),
  );
  const now = turn.now();
  let sent = 0;
  for (const who of await discovery.consenting(workspaceId)) {
    const email = emails.get(who.person);
    if (turn.signal?.aborted === true) {
      break;
    }
    if (email === undefined) {
      continue;
    }
    try {
      sent += await suggestTo(setting, { ...who, email }, turn, now);
    } catch (error) {
      // One person's failure keeps nobody else waiting, and they are looked at again next time.
      turn.report(error);
    }
  }
  return sent;
}
