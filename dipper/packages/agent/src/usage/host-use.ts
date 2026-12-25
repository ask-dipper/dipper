// Which use ran on the host's AI keys, the ones set on the server (concept/models-and-usage.md#caps).
// Each request is followed from its start to the moment its key is read, so what counts is the key
// it really went out with, even when an admin saves or removes one in the middle of a run. A run the
// host's limit let start on their key may finish on it. Any other work asks the limit first.
// Each request's use is kept as it ends as well, since Pi Durable drops that of one a person stops
// before it wrote anything, and of a stopped summary of a long conversation.
import { AsyncLocalStorage } from "node:async_hooks";
import { limitMessage, needsOwnKey, type LedgerTotals } from "@dipper/core";
import type { ModelRef } from "@earendil-works/pi-durable";
import { combine, uncounted, type Rows } from "./spending.ts";

/** A piece of work whose requests may use a host's key, inside any it is part of. */
interface Work {
  readonly model?: string;
  readonly session?: string | undefined;
  readonly note: () => void;
  readonly refuse: (why: string) => void;
  readonly within: Work | undefined;
}

/** The work, then each it is part of. */
const withAllAround = (work: Work | undefined): Work[] =>
  work === undefined ? [] : [work, ...withAllAround(work.within)];

/** What came of a request asking for a host's key. */
export interface HostAsk {
  /** Whether it got one. */
  readonly used: boolean;
  /** Why it didn't, in words for the person. */
  readonly refused?: string;
}

/** How many requests used a host's key, by AI model as provider/model. */
type Marks = ReadonlyMap<string, number>;

/** A session's requests that aren't in the usage ledger yet, as they stood at one moment. */
interface Noted {
  /** The ones that used a host's key. */
  readonly marks: Marks;
  /** What the ones that ended used, on any key, by AI model. */
  readonly ended: ReadonlyMap<string, LedgerTotals>;
}

export interface HostUse {
  /**
   * Runs one request to the model, for a conversation's provider session if it is part of one.
   * `asked` says what came of its asking for a host's key, if it has, and `ended` takes what it
   * used, before Pi Durable hears of its end.
   */
  readonly request: <T>(
    model: string,
    session: string | undefined,
    ask: (asked: () => HostAsk, ended: (used: LedgerTotals) => void) => T,
  ) => T;
  /**
   * Called as a host's key is about to be handed to the request under way. Rejects when Dipper
   * can't price its model, so nothing is ever spent there that the limit wouldn't count, and when
   * the host's limit is reached and didn't let the request's run start on their key.
   */
  readonly using: () => Promise<void>;
  /** Sets what says whether the host's limit is reached. Until then, it never is. */
  readonly limitedBy: (reached: () => Promise<boolean>) => void;
  /** Sets whether the host's limit let the session's next run start on their key. */
  readonly letThrough: (session: string, onHost: boolean) => void;
  /** Whether the session's run may go on using a host's key, whatever is spent by now. */
  readonly isLetThrough: (session: string) => boolean;
  /** Runs the work, and says whether any request in it used a host's key, or why one was refused. */
  readonly during: <T>(
    work: () => Promise<T>,
  ) => Promise<{ readonly value: T; readonly hostKey: boolean; readonly refused?: string }>;
  /** The session's requests that aren't in the usage ledger yet. */
  readonly noted: (session: string) => Noted;
  /**
   * Forgets what is in the ledger now: the use Pi Durable `kept` and, once the conversation was
   * `idle`, all that was `noted`. A model used again since keeps its own.
   */
  readonly booked: (session: string, now: Booking) => void;
}

/** The host's AI keys, the ones set on the server. */
export interface HostKeys {
  /** Whether the model's next request would go out on one, by the settings last read. */
  readonly on: (model: ModelRef) => boolean;
  /** Whether the server has one for the provider, whatever key is saved over it. */
  readonly held: (provider: string) => boolean;
  /** The use that ran on one. */
  readonly use: HostUse;
}

interface Booking {
  readonly noted: Noted;
  readonly kept: Rows;
  readonly idle: boolean;
}

const NOTHING: Noted = { marks: new Map(), ended: new Map() };

/** What the host's limit lets use their key. */
function limitGate(priced: (model: string) => boolean) {
  const started = new Set<string>();
  let limitReached = async (): Promise<boolean> => Promise.resolve(false);
  const isLetThrough = (session: string): boolean => started.has(session);
  return {
    limitedBy: (reached: () => Promise<boolean>): void => {
      limitReached = reached;
    },
    letThrough: (session: string, onHost: boolean): void => {
      if (onHost) {
        started.add(session);
      } else {
        started.delete(session);
      }
    },
    isLetThrough,
    /** Why the work can't have a host's key, if it can't. */
    refusal: async ({ model, session }: Partial<Work>): Promise<string | undefined> => {
      if (model !== undefined && !priced(model)) {
        return needsOwnKey(model);
      }
      if (session !== undefined && isLetThrough(session)) {
        return undefined;
      }
      return (await limitReached()) ? limitMessage("host") : undefined;
    },
  };
}

/** Each session's requests that aren't in the ledger yet. */
function sessionNotes() {
  const sessions = new Map<string, Noted>();
  const noted = (session: string): Noted => sessions.get(session) ?? NOTHING;
  return {
    noted,
    mark: (session: string, model: string): void => {
      const { marks, ended } = noted(session);
      const count = (marks.get(model) ?? 0) + 1;
      sessions.set(session, { marks: new Map(marks).set(model, count), ended });
    },
    /** A request outside any conversation is booked by whoever asked, so nothing is kept of it. */
    ended: (session: string | undefined, model: string, used: LedgerTotals): void => {
      if (session === undefined) {
        return;
      }
      const { marks, ended } = noted(session);
      const total = combine(used, ended.get(model), 1);
      sessions.set(session, { marks, ended: new Map(ended).set(model, total) });
    },
    booked: (session: string, { noted: before, kept, idle }: Booking): void => {
      const now = noted(session);
      // Pi Durable may have kept use that ended after the note was taken, and dropped some before.
      const dropped = idle ? uncounted(before.ended, kept) : [];
      const left = new Map(uncounted(new Map(uncounted(now.ended, kept)), dropped));
      const marks = [...now.marks].filter(
        ([model, count]) => !idle || left.has(model) || before.marks.get(model) !== count,
      );
      if (left.size + marks.length === 0) {
        sessions.delete(session);
      } else {
        sessions.set(session, { marks: new Map(marks), ended: left });
      }
    },
  };
}

export function hostUse(priced: (model: string) => boolean): HostUse {
  const working = new AsyncLocalStorage<Work>();
  const { limitedBy, letThrough, isLetThrough, refusal } = limitGate(priced);
  const notes = sessionNotes();
  return {
    request: (model, session, ask) => {
      let asked: HostAsk = { used: false };
      const refuse = (refused: string): void => {
        asked = { used: false, refused };
      };
      const note = (): void => {
        asked = { used: true };
        if (session !== undefined) {
          notes.mark(session, model);
        }
      };
      return working.run({ model, session, note, refuse, within: working.getStore() }, () =>
        ask(
          () => asked,
          (used) => {
            notes.ended(session, model, used);
          },
        ),
      );
    },
    using: async () => {
      const now = working.getStore();
      const refused = await refusal(now ?? {});
      if (refused !== undefined) {
        withAllAround(now).forEach((work) => {
          work.refuse(refused);
        });
        throw new Error(refused);
      }
      if (now?.session !== undefined) {
        letThrough(now.session, true);
      }
      withAllAround(now).forEach((work) => {
        work.note();
      });
    },
    limitedBy,
    letThrough,
    isLetThrough,
    during: async (work) => {
      let hostKey = false;
      let refused: string | undefined;
      const note = (): void => {
        hostKey = true;
      };
      const refuse = (why: string): void => {
        refused = why;
      };
      const value = await working.run({ note, refuse, within: working.getStore() }, work);
      return { value, hostKey, ...(refused === undefined ? {} : { refused }) };
    },
    noted: notes.noted,
    booked: notes.booked,
  };
}
