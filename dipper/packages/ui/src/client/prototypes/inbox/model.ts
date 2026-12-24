// The inbox prototype's made-up model: conversations several people can be in, the requests Dipper
// attaches to its messages, and what each press does. One store holds everyone's inbox, so the
// strip at the top can switch person and show the other side of a message.
import type { ShownAnswer } from "@dipper/agent/browser";
import { useCallback, useEffect, useMemo, useReducer } from "react";

export type PersonId = "maya" | "priya" | "dev" | "sam";

export interface Person {
  readonly id: PersonId;
  readonly name: string;
  readonly first: string;
  readonly email: string;
}

/** Who wrote a message: a person, or Dipper working for that person. */
export interface Author {
  readonly person: PersonId;
  readonly dipper: boolean;
}

/** A command as the message carries it, with Dipper's own words for what it does. */
export interface AttachedCommand {
  readonly name: string;
  readonly input: Readonly<Record<string, unknown>>;
  /** Written from the command and its input, never by the sender. */
  readonly does: string;
  /** What else it changes that the person might not expect, written the same way. */
  readonly also?: string;
}

/** A line of investigation the person can pick. */
export interface Choice {
  readonly label: string;
  readonly about: string;
  /** What Dipper says once it is picked. */
  readonly then: string;
}

export interface Outcome {
  readonly by: PersonId;
  readonly at: string;
  /** What was pressed, such as "Allow once". */
  readonly said: string;
  readonly allowed: boolean;
  /** The commands that ran. */
  readonly ran: readonly AttachedCommand[];
}

export interface Request {
  readonly id: string;
  readonly question: string;
  /** Who can answer it. Everyone else in the conversation only sees it. */
  readonly asks: PersonId;
  readonly commands?: readonly AttachedCommand[];
  readonly choices?: readonly Choice[];
  /** What a standing permission would cover, in a sentence. Left out where Dipper must always ask. */
  readonly always?: string;
  /** What Dipper says after the answer. */
  readonly then?: { readonly allowed: string; readonly refused: string };
  readonly outcome?: Outcome;
}

export type Attachment =
  | {
      readonly kind: "app";
      readonly title: string;
      readonly detail: string;
      /** The only people who can open it. Left out, everyone can. */
      readonly only?: readonly PersonId[];
    }
  | { readonly kind: "answer"; readonly answer: ShownAnswer }
  | { readonly kind: "file"; readonly name: string; readonly bytes: number }
  | { readonly kind: "link"; readonly title: string; readonly detail: string };

export type Entry =
  | {
      readonly kind: "message";
      readonly id: string;
      readonly from: Author;
      readonly at: string;
      readonly text: string;
      readonly attached?: readonly Attachment[];
      readonly request?: Request;
    }
  /** A routine that a message started. */
  | {
      readonly kind: "started";
      readonly id: string;
      readonly at: string;
      readonly routine: string;
      readonly owner: PersonId;
    }
  /** Where a new run of a routine begins. */
  | { readonly kind: "run"; readonly id: string; readonly at: string; readonly label: string };

type Source =
  | { readonly kind: "routine"; readonly name: string; readonly when: string }
  | { readonly kind: "alert"; readonly name: string }
  | { readonly kind: "people" };

export interface Conversation {
  readonly id: string;
  readonly title: string;
  readonly source: Source;
  readonly people: readonly PersonId[];
  readonly entries: readonly Entry[];
  readonly unread: readonly PersonId[];
  readonly done: readonly PersonId[];
}

/** What Dipper is about to say, after a pause that stands in for the work. */
interface Coming {
  readonly conversation: string;
  readonly doing: string;
  readonly from: Author;
  readonly text: string;
}

interface NewMessage {
  readonly title: string;
  readonly to: readonly PersonId[];
  readonly from: Author;
  readonly text: string;
  readonly attached?: readonly Attachment[];
  readonly request?: Omit<Request, "id" | "asks">;
}

interface State {
  readonly conversations: readonly Conversation[];
  readonly coming: readonly Coming[];
  /** Counts what was added, for IDs and for times that move on by a minute. */
  readonly added: number;
}

type Action =
  | { readonly type: "read"; readonly id: string; readonly me: PersonId }
  | { readonly type: "unread"; readonly id: string; readonly me: PersonId }
  | { readonly type: "done"; readonly id: string; readonly me: PersonId; readonly done: boolean }
  | { readonly type: "say"; readonly id: string; readonly me: PersonId; readonly text: string }
  | {
      readonly type: "answer";
      readonly id: string;
      readonly me: PersonId;
      readonly said: string;
      readonly allowed: boolean;
      readonly ran: readonly AttachedCommand[];
    }
  | { readonly type: "send"; readonly message: NewMessage }
  | { readonly type: "arrive" };

/** Monday morning in New York, so the stories never read the real clock. */
export const NOW = new Date("2026-12-07T15:20:00.000Z");
export const TIMEZONE = "America/New_York";

const without = (all: readonly PersonId[], me: PersonId): readonly PersonId[] =>
  all.filter((each) => each !== me);

const timeOf = (added: number): string =>
  new Date(NOW.getTime() + added * 1000).toISOString();

export type Said = Extract<Entry, { kind: "message" }>;

/** The newest request nobody has answered. */
export function openRequest({ entries }: Conversation): Request | undefined {
  return entries
    .flatMap((entry) =>
      entry.kind === "message" && entry.request !== undefined ? [entry.request] : [],
    )
    .findLast(({ outcome }) => outcome === undefined);
}

export const waitsOn = (conversation: Conversation, me: PersonId): boolean =>
  openRequest(conversation)?.asks === me;

export const lastMessage = ({ entries }: Conversation): Said | undefined =>
  entries.findLast((entry) => entry.kind === "message");

/** Puts a message in, which brings the conversation back to everyone but its author. */
function withMessage(conversation: Conversation, said: Said): Conversation {
  const others = said.from.dipper
    ? conversation.people
    : without(conversation.people, said.from.person);
  return {
    ...conversation,
    entries: [...conversation.entries, said],
    unread: [...new Set([...conversation.unread, ...others])],
    done: [],
  };
}

/** Whether Dipper answers: always on your own with it, and only when named in a group. */
const dipperAnswers = ({ people }: Conversation, text: string): boolean =>
  people.length === 1 || /@?\bdipper\b/iu.test(text);

const PLACEHOLDER_REPLY =
  "This is a prototype, so I have nothing real to add. In Dipper I’d answer here, with this conversation as context.";

function update(
  state: State,
  id: string,
  change: (conversation: Conversation) => Conversation,
): State {
  return {
    ...state,
    added: state.added + 1,
    conversations: state.conversations.map((each) => (each.id === id ? change(each) : each)),
  };
}

function spoken(state: State, { id, me, text }: Extract<Action, { type: "say" }>): State {
  const conversation = state.conversations.find((each) => each.id === id);
  if (conversation === undefined) {
    return state;
  }
  const next = update(state, id, (each) =>
    withMessage(each, {
      kind: "message",
      id: `m${String(state.added)}`,
      from: { person: me, dipper: false },
      at: timeOf(state.added),
      text,
    }),
  );
  return dipperAnswers(conversation, text)
    ? {
        ...next,
        coming: [
          ...next.coming,
          {
            conversation: id,
            doing: "Thinking…",
            from: { person: me, dipper: true },
            text: PLACEHOLDER_REPLY,
          },
        ],
      }
    : next;
}

function answered(state: State, action: Extract<Action, { type: "answer" }>): State {
  const { id, me, said: pressed, allowed, ran } = action;
  const conversation = state.conversations.find((each) => each.id === id);
  const request = conversation === undefined ? undefined : openRequest(conversation);
  if (request?.asks !== me) {
    return state;
  }
  const outcome: Outcome = { by: me, at: timeOf(state.added), said: pressed, allowed, ran };
  const next = update(state, id, (each) => ({
    ...each,
    entries: each.entries.map((entry) =>
      entry.kind === "message" && entry.request?.id === request.id
        ? { ...entry, request: { ...entry.request, outcome } }
        : entry,
    ),
  }));
  const picked = request.choices?.find(({ label }) => label === pressed)?.then;
  const text = picked ?? (allowed ? request.then?.allowed : request.then?.refused);
  return text === undefined
    ? next
    : {
        ...next,
        coming: [
          ...next.coming,
          {
            conversation: id,
            doing: ran.length > 0 ? "Running what you allowed…" : "Working on it…",
            from: { person: me, dipper: true },
            text,
          },
        ],
      };
}

function sent(state: State, { message }: Extract<Action, { type: "send" }>): State {
  const { title, to, from, text, attached, request } = message;
  const id = `c${String(state.added)}`;
  const people = [...new Set([from.person, ...to])];
  const asked = to.find((person) => person !== from.person) ?? from.person;
  const conversation: Conversation = {
    id,
    title,
    source: { kind: "people" },
    people,
    entries: [
      {
        kind: "message",
        id: `m${String(state.added)}`,
        from,
        at: timeOf(state.added),
        text,
        ...(attached === undefined ? {} : { attached }),
        ...(request === undefined ? {} : { request: { ...request, id: `r-${id}`, asks: asked } }),
      },
    ],
    unread: people.length === 1 ? people : without(people, from.person),
    done: [],
  };
  return {
    ...state,
    added: state.added + 1,
    conversations: [conversation, ...state.conversations],
  };
}

function arrived(state: State): State {
  const [first, ...coming] = state.coming;
  if (first === undefined) {
    return state;
  }
  return {
    ...update(state, first.conversation, (each) =>
      withMessage(each, {
        kind: "message",
        id: `m${String(state.added)}`,
        from: first.from,
        at: timeOf(state.added),
        text: first.text,
      }),
    ),
    coming,
  };
}

function reduce(state: State, action: Action): State {
  switch (action.type) {
    case "read":
      return update(state, action.id, (each) => ({
        ...each,
        unread: without(each.unread, action.me),
      }));
    case "unread":
      return update(state, action.id, (each) => ({
        ...each,
        unread: [...without(each.unread, action.me), action.me],
      }));
    case "done":
      return update(state, action.id, (each) => ({
        ...each,
        done: action.done ? [...without(each.done, action.me), action.me] : without(each.done, action.me),
        unread: without(each.unread, action.me),
      }));
    case "say":
      return spoken(state, action);
    case "answer":
      return answered(state, action);
    case "send":
      return sent(state, action);
    case "arrive":
      return arrived(state);
  }
}

export interface Inbox {
  readonly me: PersonId;
  /** The person's conversations, newest message first. */
  readonly conversations: readonly Conversation[];
  readonly doing: (id: string) => string | undefined;
  readonly read: (id: string) => void;
  readonly markUnread: (id: string) => void;
  readonly setDone: (id: string, done: boolean) => void;
  readonly say: (id: string, text: string) => void;
  readonly answer: (
    id: string,
    answer: {
      readonly said: string;
      readonly allowed: boolean;
      readonly ran: readonly AttachedCommand[];
    },
  ) => void;
  readonly send: (message: NewMessage) => void;
}

/** How long the pretend work takes. */
const WORK_MS = 1400;

export function useInbox(start: readonly Conversation[], me: PersonId): Inbox {
  const [state, act] = useReducer(reduce, { conversations: start, coming: [], added: 1 });
  const next = state.coming[0];
  useEffect(() => {
    if (next === undefined) {
      return undefined;
    }
    const timer = setTimeout(() => {
      act({ type: "arrive" });
    }, WORK_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [next]);
  const conversations = useMemo(
    () =>
      state.conversations
        .filter(({ people }) => people.includes(me))
        .toSorted((a, b) =>
          (lastMessage(b)?.at ?? "").localeCompare(lastMessage(a)?.at ?? ""),
        ),
    [state.conversations, me],
  );
  const read = useCallback(
    (id: string) => {
      act({ type: "read", id, me });
    },
    [me],
  );
  return {
    me,
    conversations,
    doing: (id) => state.coming.find((each) => each.conversation === id)?.doing,
    read,
    markUnread: (id) => {
      act({ type: "unread", id, me });
    },
    setDone: (id, done) => {
      act({ type: "done", id, me, done });
    },
    say: (id, text) => {
      act({ type: "say", id, me, text });
    },
    answer: (id, answer) => {
      act({ type: "answer", id, me, ...answer });
    },
    send: (message) => {
      act({ type: "send", message });
    },
  };
}
