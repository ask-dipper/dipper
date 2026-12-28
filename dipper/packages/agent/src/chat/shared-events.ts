// What else a chat's stream sends once the chat was shared (concept/chat.md#shared-chats): the
// messages others send, who is in it and who waits, and its end for someone who lost access.
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { AgentEvent as PiEvent, Conversation, EntryRecord } from "@earendil-works/pi-durable";
import { personKey } from "@dipper/core";
import type { HistoryItem } from "@dipper/core/browser";
import { imageRefs } from "../attachments/images.ts";
import { mayRead, type Workspace } from "../conversations/access.ts";
import type { Store } from "../conversations/conversations.ts";
import { infoFor } from "../conversations/conversations.ts";
import { InfoDoc, WaitingDoc } from "../conversations/docs.ts";
import { messageDataOf } from "../conversations/message-entry.ts";
import { NOTICE } from "../conversations/notice.ts";
import { holderOf } from "../conversations/floor.ts";
import { sharingOf } from "../conversations/sharing.ts";
import type { AgentEvent } from "../types.ts";
import { authored, keptItem } from "./history.ts";

const context = BACKGROUND_CONTEXT;

/** How often an open stream checks that its person may still read the chat. */
const CHECK_EVERY_MS = 5000;

type Listener = (event: AgentEvent) => void;

function itemOf(entry: EntryRecord, owner: string): HistoryItem | undefined {
  if (entry.kind === NOTICE) {
    return typeof entry.data === "string" ? { type: "dipper", text: entry.data } : undefined;
  }
  const data = messageDataOf(entry);
  const message = entry.model?.[0];
  if (data === undefined || message === undefined) {
    return undefined;
  }
  const item = keptItem(data, imageRefs(String(entry.id), message, 0), []);
  return item === undefined ? undefined : authored(item, data.approver ?? data.by ?? owner);
}

export interface SharedWatch {
  /** Sends the events on to a person who may still read them, and ends their stream otherwise. */
  readonly pass: (events: readonly AgentEvent[]) => Promise<void>;
  /** The same for a turn's own events, of which only its sender gets those that move the page. */
  readonly passTurn: (events: readonly AgentEvent[]) => Promise<void>;
  /** Sends what the Pi events mean to the people of a shared chat. */
  readonly also: (events: readonly PiEvent[]) => Promise<void>;
  /** Checks the person's access now, as after someone was removed. */
  readonly check: () => Promise<void>;
  readonly stop: () => Promise<void>;
}

const CHANGES_TURN = new Set<PiEvent["type"]>(["run_start", "run_end", "submission"]);

/** The messages and notices among the events, as the chat draws them. */
function itemsOf(events: readonly PiEvent[], owner: string): AgentEvent[] {
  return events.flatMap((event): AgentEvent[] => {
    const item =
      event.type === "message_end" || event.type === "entry_appended"
        ? itemOf(event.entry, owner)
        : undefined;
    return item === undefined ? [] : [{ type: "item", item }];
  });
}

/** What changes the page someone is on, which only their own message may do. */
const MOVES_PAGE = new Set<AgentEvent["type"]>(["open", "open_conversation"]);

/** How old an answer about the workspace may be while a reply streams in, piece by piece. */
const FRESH_MS = 250;

/** Gives an answer again for FRESH_MS, by what was asked. */
function latelyAsked<T>(): (key: string, read: () => Promise<T>) => Promise<T> {
  const kept = new Map<string, { readonly at: number; readonly answer: Promise<T> }>();
  return async (key, read) => {
    const now = performance.now();
    const last = kept.get(key);
    if (last !== undefined && now - last.at < FRESH_MS) {
      return last.answer;
    }
    const answer = read();
    kept.set(key, { at: now, answer });
    return answer;
  };
}

/** The workspace, asked at most every FRESH_MS, since each answer reads a file. */
function briefly({ sharing, lists, lacks, managed, nameOf }: Workspace): Workspace {
  const flags = latelyAsked<boolean>();
  const keys = latelyAsked<string[]>();
  return {
    sharing: async () => flags("sharing", sharing),
    lists: async (email) => flags(`lists:${email}`, async () => lists(email)),
    managed: async (email) => keys(email, async () => managed(email)),
    lacks,
    nameOf,
  };
}

type Seen = Pick<SharedWatch, "pass" | "check"> & { readonly end: () => void };

/** Lets events through only while the person may read the chat, and says once that they can't. */
function gate(
  mayStill: () => Promise<boolean>,
  /** The same, asked before every event. */
  mayStillOften: () => Promise<boolean>,
  listener: Listener,
): Seen {
  const state = { ended: false };
  const isEnded = (): boolean => state.ended;
  const look = async (may: () => Promise<boolean>): Promise<void> => {
    // Another check may end it while this one asks.
    if (!isEnded() && !(await may()) && !isEnded()) {
      state.ended = true;
      listener({ type: "closed" });
    }
  };
  return {
    check: async () => look(mayStill),
    pass: async (events) => {
      if (events.length > 0) {
        await look(mayStillOften);
      }
      if (!isEnded()) {
        events.forEach(listener);
      }
    },
    end: () => {
      state.ended = true;
    },
  };
}

/** Calls back as people come and go, or a message starts or stops waiting. */
async function onDocs(
  { harness }: Store,
  { id }: Conversation,
  changed: () => Promise<void>,
): Promise<() => Promise<void>> {
  const docs = await Promise.all([
    harness.watchDoc(InfoDoc, id, context),
    harness.watchDoc(WaitingDoc, id, context),
  ]);
  for (const doc of docs) {
    doc?.start(changed);
  }
  return async () => {
    await Promise.all(docs.map(async (doc) => doc?.stop()));
  };
}

export async function sharedWatch(
  store: Store,
  { email, conversation }: { readonly email: string; readonly conversation: Conversation },
  listener: Listener,
): Promise<SharedWatch> {
  const info = async () => infoFor(store, String(conversation.id));
  const may = (workspace: Workspace) => async () => mayRead(workspace, await info(), email);
  const seen = gate(may(store.workspace), may(briefly(store.workspace)), listener);
  let sent = "";
  // A turn may be over by the time its last events are sent.
  let answered: string | undefined;
  const tell = async (): Promise<void> => {
    const sharing = await sharingOf(store, { email, conversation }, await info());
    answered = sharing?.answering ?? answered;
    const now = JSON.stringify(sharing ?? null);
    if (sharing !== undefined && now !== sent) {
      sent = now;
      await seen.pass([{ type: "sharing", sharing }]);
    }
  };
  const stopDocs = await onDocs(store, conversation, async () => {
    await seen.check();
    await tell();
  });
  const timer = setInterval(() => {
    // One that fails is made again before the next event, which isn't sent until it succeeds.
    seen.check().catch(() => undefined);
  }, CHECK_EVERY_MS);
  timer.unref();
  await tell();
  const answersThem = async (): Promise<boolean> => {
    const now = await info();
    const by = (await holderOf(store, conversation))?.by ?? answered;
    return now?.shared !== true || by === personKey(email);
  };
  return {
    pass: seen.pass,
    passTurn: async (events) => {
      const moves = events.some(({ type }) => MOVES_PAGE.has(type));
      const own = !moves || (await answersThem());
      await seen.pass(own ? events : events.filter(({ type }) => !MOVES_PAGE.has(type)));
    },
    check: seen.check,
    also: async (events) => {
      const now = await info();
      if (now?.shared === true) {
        await seen.pass(itemsOf(events, now.owner));
        if (events.some(({ type }) => CHANGES_TURN.has(type))) {
          await tell();
        }
      }
    },
    stop: async () => {
      seen.end();
      clearInterval(timer);
      await stopDocs();
    },
  };
}
