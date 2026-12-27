// How a shared chat's events change what is on screen (concept/chat.md#shared-chats): who is in it,
// whose messages wait, and what others write.
import type { ChatPerson, HistoryItem, Sharing } from "@dipper/core/browser";
import type { StreamEvent } from "@dipper/agent/browser";
import { Value } from "typebox/value";
import type { ChatView, Segment, Submitted } from "./state.ts";

/** Whether the turn under way, or the last one, is the person's own. */
export const isOwnTurn = ({ sharing, turn }: Pick<ChatView, "sharing" | "turn">): boolean =>
  sharing === undefined || turn === undefined || turn === sharing.you;

/** Whether the person may stop the reply: it is theirs, or the chat is. */
export const mayStop = (view: Pick<ChatView, "sharing" | "turn">): boolean =>
  isOwnTurn(view) ||
  view.sharing?.people.some(({ email, owner }) => owner === true && email === view.sharing?.you) ===
    true;

/** Those in the chat now, and those who left, whose messages still need a name. */
function peopleAfter(before: Sharing | undefined, now: Sharing): ChatPerson[] {
  const gone = (before?.people ?? [])
    .filter(({ email }) => !now.people.some((each) => each.email === email))
    .map(({ owner: _owner, ...person }): ChatPerson => ({ ...person, left: true }));
  return [...now.people, ...gone];
}

const waitsIn = (sharing: Sharing | undefined, id: string): boolean =>
  sharing?.queue.some(({ message }) => message === id) === true;

/** The chat with who is in it now, and the person's messages that wait in its line. */
function withSharing(view: ChatView, now: Sharing): ChatView {
  const { sent, sharing: before } = view;
  const waits = sent !== undefined && waitsIn(now, sent.requestId);
  // One that left the line wasn't answered: it was taken back, or Dipper says why it couldn't be.
  const kept = view.waiting.filter(
    ({ requestId }) => waitsIn(now, requestId) || !waitsIn(before, requestId),
  );
  return {
    ...view,
    sharing: { ...now, people: peopleAfter(before, now) },
    turn: now.answering ?? view.turn,
    // Auto is off once a chat is shared.
    approval: view.approval === undefined ? undefined : "manual",
    approvals: ["manual"],
    sent: waits ? undefined : sent,
    waiting: waits ? [...kept, sent] : kept,
  };
}

type PersonItem = Extract<HistoryItem, { type: "person" }>;

const isShown = ({ history, live, sent }: ChatView, id: string | undefined): boolean =>
  id !== undefined &&
  (sent?.requestId === id ||
    history.some((item) => item.type === "person" && item.requestId === id) ||
    live.some(
      (segment) =>
        (segment.kind === "person" && segment.requestId === id) ||
        (segment.kind === "item" &&
          segment.item.type === "person" &&
          segment.item.requestId === id),
    ));

function withMessage(view: ChatView, item: PersonItem): ChatView {
  if (isShown(view, item.requestId)) {
    return view;
  }
  const own: Submitted | undefined = view.waiting.find(
    ({ requestId }) => requestId === item.requestId,
  );
  const segment: Segment = own === undefined ? { kind: "item", item } : { kind: "person", ...own };
  return {
    ...view,
    live: [...view.live, segment],
    waiting: view.waiting.filter((each) => each !== own),
  };
}

/** The chat with what someone wrote or answered, unless it is on screen already. */
function withItem(view: ChatView, item: HistoryItem): ChatView {
  if (item.type === "person") {
    return withMessage(view, item);
  }
  if (item.type === "dipper") {
    return { ...view, live: [...view.live, { kind: "dipper", text: item.text }] };
  }
  const own = item.type === "answers" && item.by === view.sharing?.you;
  return own ? view : { ...view, live: [...view.live, { kind: "item", item }] };
}

/** Whether a read of the history holds the item. */
export const isSaved = (
  history: readonly HistoryItem[],
  saved: ReadonlySet<string>,
  item: HistoryItem,
): boolean =>
  item.type === "person" && item.requestId !== undefined
    ? saved.has(item.requestId)
    : history.some((each) => Value.Equal(each, item));

type SharedEvent = Extract<StreamEvent, { type: "sharing" | "item" | "closed" }>;

export const isSharedEvent = (event: StreamEvent): event is SharedEvent =>
  event.type === "sharing" || event.type === "item" || event.type === "closed";

export function withSharedEvent(view: ChatView, event: SharedEvent): ChatView {
  switch (event.type) {
    case "sharing":
      return withSharing(view, event.sharing);
    case "item":
      return withItem(view, event.item);
    case "closed":
      return {
        history: [],
        questions: [],
        settled: [],
        live: [],
        waiting: [],
        running: false,
        conversation: view.conversation,
        closed: true,
      };
  }
}
