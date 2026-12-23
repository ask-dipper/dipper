// Replies that haven't been read (concept/chat.md#conversations): a dot on the top bar's chat
// button, in the panel's Recent list, and on Home's recent conversations. A reply is read once its
// conversation is on screen in the open panel.
import { useEffect, useMemo, type ReactNode } from "react";
import { useEvery } from "../data/refresh.ts";
import type { ChatApi } from "./chat-api.ts";
import type { ConversationSummary } from "@dipper/agent/browser";

/** How often the conversations load again, to find a reply to one that isn't on screen. */
const LIST_EVERY_MS = 30_000;

/** The dot, with words for a screen reader. */
export function UnreadDot(): ReactNode {
  return (
    <span className="flex shrink-0 items-center">
      <span aria-hidden className="size-2 rounded-full bg-brand" />
      <span className="sr-only">Unread reply</span>
    </span>
  );
}

/** The conversations with the one on screen as read, since the person is reading it. */
export function withoutShown(
  conversations: readonly ConversationSummary[],
  shown: string | undefined,
): readonly ConversationSummary[] {
  const reading = conversations.some(({ id, unread }) => id === shown && unread);
  return reading
    ? conversations.map((each) => (each.id === shown ? { ...each, unread: false } : each))
    : conversations;
}

interface Reading {
  readonly conversations: readonly ConversationSummary[];
  /** The conversation on screen. None while the panel is closed. */
  readonly shown: string | undefined;
  /** Loads the conversations again. */
  readonly refresh: () => void;
}

/** A failed mark leaves the dot, and the next listing tries again. */
const later = (): void => undefined;

/**
 * Tells the server the conversation on screen is read whenever it holds an unread reply, and
 * loads the conversations again every so often while the tab shows.
 */
export function useUnread(api: ChatApi, { conversations, shown, refresh }: Reading): void {
  const { read } = api;
  const reading = useMemo(
    () => conversations.some(({ id, unread }) => id === shown && unread),
    [conversations, shown],
  );
  useEffect(() => {
    if (reading && shown !== undefined) {
      read(shown).then(refresh, later);
    }
  }, [reading, shown, read, refresh]);
  useEvery(refresh, LIST_EVERY_MS);
}
