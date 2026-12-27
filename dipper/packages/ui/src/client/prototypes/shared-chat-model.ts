// PROTOTYPE for issue 1169, never shipped: the rules of a shared chat as a small state machine, with
// made-up people and answers. Everyone in the chat sees all of it, and each turn runs with the
// access of the person who sent it.

import { firstName, namesOf, OWNER, personOf, type PersonId } from "./shared-chat-people.ts";

export type Item =
  | {
      readonly kind: "message";
      readonly id: number;
      readonly author: PersonId;
      readonly text: string;
      /** Sent during the author's own run, which it steers. */
      readonly steered: boolean;
    }
  | {
      readonly kind: "answer";
      readonly id: number;
      readonly to: PersonId;
      readonly text: string;
    }
  | {
      readonly kind: "change";
      readonly id: number;
      readonly askedBy: PersonId;
      readonly state: "open" | "allowed" | "declined" | "expired";
    }
  | { readonly kind: "note"; readonly id: number; readonly text: string };

export interface Waiting {
  readonly id: number;
  readonly author: PersonId;
  readonly text: string;
}

export interface SharedChatState {
  readonly viewer: PersonId;
  /** The people invited, without the owner. */
  readonly invited: readonly PersonId[];
  /** Auto stays off once a chat was ever shared: other people's words are still in it. */
  readonly everShared: boolean;
  readonly ownerGone: boolean;
  /** The admin's switch for the workspace. */
  readonly sharingOn: boolean;
  readonly items: readonly Item[];
  readonly waiting: readonly Waiting[];
  readonly running: Waiting | undefined;
  /** Holds Dipper mid-run, to try things while it is busy. */
  readonly held: boolean;
  readonly audit: readonly string[];
  /** The last item each person has seen. */
  readonly seen: Readonly<Record<PersonId, number>>;
  readonly nextId: number;
}

export type Action =
  | { readonly type: "view"; readonly as: PersonId }
  | { readonly type: "invite"; readonly people: readonly PersonId[] }
  | { readonly type: "remove"; readonly person: PersonId }
  | { readonly type: "leave" }
  | { readonly type: "send"; readonly text: string }
  | { readonly type: "takeBack"; readonly id: number }
  | { readonly type: "finish" }
  | { readonly type: "decide"; readonly id: number; readonly allow: boolean }
  | { readonly type: "sharing"; readonly on: boolean }
  | { readonly type: "ownerLeaves" }
  | { readonly type: "hold"; readonly on: boolean }
  | { readonly type: "reset"; readonly to: SharedChatState };

export const isShared = (state: SharedChatState): boolean => state.invited.length > 0;

export function canOpen(state: SharedChatState, person: PersonId): boolean {
  return person === OWNER ? !state.ownerGone : state.sharingOn && state.invited.includes(person);
}

export const canWrite = (state: SharedChatState, person: PersonId): boolean =>
  canOpen(state, person) && !state.ownerGone;

export const hasUnread = (state: SharedChatState, person: PersonId): boolean =>
  canOpen(state, person) && (state.seen[person] ?? 0) < (state.items.at(-1)?.id ?? 0);

type NewItem =
  | Omit<Extract<Item, { kind: "message" }>, "id">
  | Omit<Extract<Item, { kind: "answer" }>, "id">
  | Omit<Extract<Item, { kind: "change" }>, "id">
  | Omit<Extract<Item, { kind: "note" }>, "id">;

const add = (state: SharedChatState, item: NewItem): SharedChatState => ({
  ...state,
  items: [...state.items, { ...item, id: state.nextId }],
  nextId: state.nextId + 1,
});

const note = (state: SharedChatState, text: string): SharedChatState =>
  add(state, { kind: "note", text });

const record = (state: SharedChatState, line: string): SharedChatState => ({
  ...state,
  audit: [...state.audit, line],
});

/** Starts the next waiting message's own turn once nothing runs. */
function startNext(state: SharedChatState): SharedChatState {
  const [next, ...waiting] = state.waiting;
  if (state.running !== undefined || next === undefined) {
    return state;
  }
  return {
    ...add(state, { kind: "message", author: next.author, text: next.text, steered: false }),
    waiting,
    running: next,
  };
}

/** What a turn comes to, which depends only on what its sender can do. */
function reply({ author, text }: Waiting): NewItem {
  const { margin, edits } = personOf(author);
  const answer = (words: string): NewItem => ({ kind: "answer", to: author, text: words });
  if (/margin|cogs/iu.test(text)) {
    return answer(
      margin
        ? "Two products explain most of the drop in margin:\n\n- **Packable Rain Shell**: 41.2%, down 6.3 points on discounts\n- **Cozy Hoodie**: 52.8%, down 2.1 points on freight"
        : "I can’t look up margin by product for you, because your access doesn’t include margin. I can still talk through the margin numbers already in this chat.",
    );
  }
  if (/rename|change|publish|update/iu.test(text)) {
    return edits
      ? { kind: "change", askedBy: author, state: "open" }
      : answer("I can’t rename an app for you, because your access is view only.");
  }
  return answer(
    "**Email** grew most last week: net revenue was **$12,400**, up 18% on the week before. Paid social was flat.",
  );
}

function finish(state: SharedChatState): SharedChatState {
  return state.running === undefined
    ? state
    : startNext({ ...add(state, reply(state.running)), running: undefined });
}

function send(state: SharedChatState, text: string): SharedChatState {
  const author = state.viewer;
  if (!canWrite(state, author) || text.trim() === "") {
    return state;
  }
  if (state.running?.author === author) {
    const steered = add(state, { kind: "message", author, text, steered: true });
    return { ...steered, running: { ...state.running, text: `${state.running.text}\n${text}` } };
  }
  return startNext({
    ...state,
    waiting: [...state.waiting, { id: state.nextId, author, text }],
    nextId: state.nextId + 1,
  });
}

/** Ends what people who lost access had going: their run, waiting messages and open changes. */
function stopFor(state: SharedChatState, gone: (person: PersonId) => boolean): SharedChatState {
  const { running } = state;
  return startNext({
    ...state,
    running: running !== undefined && gone(running.author) ? undefined : running,
    waiting: state.waiting.filter(({ author }) => !gone(author)),
    items: state.items.map((item) =>
      item.kind === "change" && item.state === "open" && gone(item.askedBy)
        ? { ...item, state: "expired" }
        : item,
    ),
  });
}

function invite(state: SharedChatState, people: readonly PersonId[]): SharedChatState {
  const fresh = people.filter((person) => person !== OWNER && !state.invited.includes(person));
  if (state.viewer !== OWNER || state.ownerGone || !state.sharingOn) {
    return state;
  }
  if (fresh.length === 0) {
    return state;
  }
  const joined = { ...state, invited: [...state.invited, ...fresh], everShared: true };
  return fresh.reduce(
    (now, person) =>
      record(
        now,
        `${personOf(OWNER).email} invited ${personOf(person).email} and accepted responsibility`,
      ),
    // One line in the chat however many people join, and one in the audit record for each.
    note(joined, `${firstName(OWNER)} added ${namesOf(fresh)}`),
  );
}

function drop(state: SharedChatState, person: PersonId, left: boolean): SharedChatState {
  if (!state.invited.includes(person) || (!left && state.viewer !== OWNER)) {
    return state;
  }
  const without = { ...state, invited: state.invited.filter((each) => each !== person) };
  const said = left
    ? `${firstName(person)} left`
    : `${firstName(OWNER)} removed ${firstName(person)}`;
  const line = left
    ? `${personOf(person).email} left`
    : `${personOf(OWNER).email} removed ${personOf(person).email}`;
  return record(
    note(
      stopFor(without, (each) => each === person),
      said,
    ),
    line,
  );
}

function setSharing(state: SharedChatState, on: boolean): SharedChatState {
  const next = record(
    { ...state, sharingOn: on },
    `Admin turned shared chats ${on ? "on" : "off"}`,
  );
  return on ? next : stopFor(next, (person) => person !== OWNER);
}

function ownerLeaves(state: SharedChatState): SharedChatState {
  if (state.ownerGone) {
    return state;
  }
  const stopped = stopFor({ ...state, ownerGone: true, waiting: [] }, () => true);
  return record(
    note(stopped, `${firstName(OWNER)} left the workspace`),
    `${personOf(OWNER).email} left the workspace`,
  );
}

function decide(state: SharedChatState, id: number, allow: boolean): SharedChatState {
  const change = state.items.find((item) => item.id === id);
  if (
    change?.kind !== "change" ||
    change.state !== "open" ||
    change.askedBy !== state.viewer ||
    !canWrite(state, state.viewer)
  ) {
    return state;
  }
  const decided: SharedChatState = {
    ...state,
    items: state.items.map((item) =>
      item === change ? { ...change, state: allow ? "allowed" : "declined" } : item,
    ),
  };
  return allow
    ? record(decided, `${personOf(state.viewer).email} allowed app.rename, run with their access`)
    : decided;
}

function apply(state: SharedChatState, action: Action): SharedChatState {
  switch (action.type) {
    case "view":
      return { ...state, viewer: action.as };
    case "invite":
      return invite(state, action.people);
    case "remove":
      return drop(state, action.person, false);
    case "leave":
      return drop(state, state.viewer, true);
    case "send":
      return send(state, action.text);
    case "takeBack":
      return {
        ...state,
        waiting: state.waiting.filter(
          ({ id, author }) => id !== action.id || author !== state.viewer,
        ),
      };
    case "finish":
      return finish(state);
    case "decide":
      return decide(state, action.id, action.allow);
    case "sharing":
      return setSharing(state, action.on);
    case "ownerLeaves":
      return ownerLeaves(state);
    case "hold":
      return { ...state, held: action.on };
    case "reset":
      return action.to;
  }
}

/** Applies an action, then marks everything read for whoever is looking. */
export function reduce(state: SharedChatState, action: Action): SharedChatState {
  const next = apply(state, action);
  return canOpen(next, next.viewer)
    ? { ...next, seen: { ...next.seen, [next.viewer]: next.items.at(-1)?.id ?? 0 } }
    : next;
}

/** Maya's own chat, before she shares it. */
const PRIVATE: SharedChatState = {
  viewer: "maya",
  invited: [],
  everShared: false,
  ownerGone: false,
  sharingOn: true,
  items: [
    {
      kind: "message",
      id: 1,
      author: "maya",
      text: "How did margin look last week?",
      steered: false,
    },
    {
      kind: "answer",
      id: 2,
      to: "maya",
      text: "Gross margin was **58.4%** last week, down 1.9 points on the week before. Most of the drop came from discounts.",
    },
  ],
  waiting: [],
  running: undefined,
  held: false,
  audit: [],
  seen: { maya: 2 },
  nextId: 3,
};

/** The chat after these steps, so every starting point is one the rules can reach. */
export const after = (...actions: readonly Action[]): SharedChatState =>
  actions.reduce(reduce, PRIVATE);
