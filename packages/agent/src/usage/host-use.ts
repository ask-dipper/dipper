// Which use ran on the host's AI keys, the ones set on the server (concept/models-and-usage.md#caps).
// Each request is followed from its start to the moment its key is read, so what counts is the key
// it really went out with, even when an admin saves or removes one in the middle of a run. A run the
// host's limit let start on their key may finish on it. Any other work asks the limit first.
import { AsyncLocalStorage } from "node:async_hooks";
import { limitMessage, needsOwnKey } from "@dipper/core";

/** A piece of work whose requests may use a host's key, inside any it is part of. */
interface Work {
  readonly model?: string;
  readonly session?: string | undefined;
  readonly note: () => void;
  readonly refuse?: (why: string) => void;
  readonly within: Work | undefined;
}

/** What came of a request asking for a host's key. */
export interface HostAsk {
  /** Whether it got one. */
  readonly used: boolean;
  /** Why it didn't, in words for the person. */
  readonly refused?: string;
}

/** How many requests used a host's key, by AI model as provider/model. */
type Marks = ReadonlyMap<string, number>;

export interface HostUse {
  /**
   * Runs one request to the model, for a conversation's provider session if it is part of one.
   * `asked` says what came of its asking for a host's key, if it has.
   */
  readonly request: <T>(
    model: string,
    session: string | undefined,
    ask: (asked: () => HostAsk) => T,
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
  /** Runs the work, and says whether any request in it used a host's key. */
  readonly during: <T>(
    work: () => Promise<T>,
  ) => Promise<{ readonly value: T; readonly hostKey: boolean }>;
  /** The session's requests that used a host's key and aren't in the usage ledger yet. */
  readonly marks: (session: string) => Marks;
  /** Forgets these marks once they are in the ledger. A model used again since keeps its own. */
  readonly booked: (session: string, marks: Marks) => void;
}

const NONE: Marks = new Map();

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

/** Each session's requests on a host's key that aren't in the ledger yet. */
function sessionMarks() {
  const sessions = new Map<string, Marks>();
  return {
    mark: (session: string, model: string): void => {
      const marks = new Map(sessions.get(session));
      sessions.set(session, marks.set(model, (marks.get(model) ?? 0) + 1));
    },
    marks: (session: string): Marks => sessions.get(session) ?? NONE,
    booked: (session: string, marks: Marks): void => {
      const left = [...(sessions.get(session) ?? NONE)].filter(
        ([model, count]) => marks.get(model) !== count,
      );
      if (left.length === 0) {
        sessions.delete(session);
      } else {
        sessions.set(session, new Map(left));
      }
    },
  };
}

export function hostUse(priced: (model: string) => boolean): HostUse {
  const working = new AsyncLocalStorage<Work>();
  const { limitedBy, letThrough, isLetThrough, refusal } = limitGate(priced);
  const { mark, marks, booked } = sessionMarks();
  return {
    request: (model, session, ask) => {
      let asked: HostAsk = { used: false };
      const refuse = (refused: string): void => {
        asked = { used: false, refused };
      };
      const note = (): void => {
        asked = { used: true };
        if (session !== undefined) {
          mark(session, model);
        }
      };
      return working.run({ model, session, note, refuse, within: working.getStore() }, () =>
        ask(() => asked),
      );
    },
    using: async () => {
      const now = working.getStore();
      const refused = await refusal(now ?? {});
      if (refused !== undefined) {
        now?.refuse?.(refused);
        throw new Error(refused);
      }
      if (now?.session !== undefined) {
        letThrough(now.session, true);
      }
      for (let work = now; work !== undefined; work = work.within) {
        work.note();
      }
    },
    limitedBy,
    letThrough,
    isLetThrough,
    during: async (work) => {
      let hostKey = false;
      const note = (): void => {
        hostKey = true;
      };
      const value = await working.run({ note, within: working.getStore() }, work);
      return { value, hostKey };
    },
    marks,
    booked,
  };
}
