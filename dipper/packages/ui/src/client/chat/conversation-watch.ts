// One conversation's event stream and the history reads it triggers. The session chooses which
// conversation to watch and supplies the reducer and browser effects.
import type { StreamEvent } from "@dipper/agent/browser";
import { errorMessage, hasCode } from "../data/load.ts";
import type { ChatApi } from "./chat-api.ts";
import type { ChatAction, Detail } from "./state.ts";
import { watchWithRetry } from "./stream-watch.ts";

export interface ConversationEffects {
  readonly onEvent: (event: StreamEvent) => void;
  readonly stop: () => void;
}

export interface ConversationWatch {
  readonly id: string;
  readonly load: () => void;
  readonly reconnect: () => Promise<undefined> | undefined;
  readonly stop: () => void;
}

interface WatchCallbacks {
  readonly dispatch: (action: ChatAction) => void;
  readonly onRunEnd: () => void;
  readonly onOpenConversation: (conversationId: string) => void;
  readonly onOpen: () => void;
  /** The person can't have the conversation any more. */
  readonly onLost: () => void;
  /** A read of the conversation that began before the watch, or with it. None for a new one. */
  readonly first: Promise<Detail> | undefined;
  /** The conversation was removed while it was open, as from another window. */
  readonly onClosed: () => void;
  readonly effects: ConversationEffects | undefined;
  /** Whether the view was kept from an earlier watch, which may have missed the end of a run. */
  readonly kept: boolean;
}

/** Whether an error says the person can't have the conversation, whatever they could before. */
const isLost = (error: unknown): boolean =>
  hasCode(error, "forbidden") || hasCode(error, "not_found");

/**
 * Shows the first read of a conversation as soon as it comes, without waiting for the stream. The
 * read that follows the stream's opening then covers what happened between the two, and reports a
 * failure, so one here says nothing. The returned function drops the read once a newer one counts.
 */
function showFirst(first: Promise<Detail> | undefined, show: (detail: Detail) => void): () => void {
  let waiting = true;
  first?.then(
    (detail) => {
      if (waiting) {
        show(detail);
      }
    },
    () => undefined,
  );
  return () => {
    waiting = false;
  };
}

interface HistoryLoader {
  /** Reads the history again. */
  readonly load: () => void;
  /** Reads it as the stream opens, still showing the first read if that comes sooner. */
  readonly loadOnOpen: () => void;
  readonly cancel: () => void;
}

function createHistoryLoader(
  conversation: string,
  api: ChatApi,
  { dispatch, onLost, first }: Pick<WatchCallbacks, "dispatch" | "onLost" | "first">,
  isLive: () => boolean,
): HistoryLoader {
  let reading: AbortController | undefined;
  const show = (detail: Detail): void => {
    dispatch({ type: "loaded", conversation, detail });
  };
  const dropFirst = showFirst(first, show);
  const loadOnOpen = (): void => {
    if (!isLive()) {
      return;
    }
    // Only the newest read's history or error counts.
    reading?.abort();
    const current = new AbortController();
    reading = current;
    const finish = (settle: () => void): void => {
      if (reading === current) {
        reading = undefined;
        dropFirst();
        settle();
      }
    };
    void api.get(conversation, current.signal).then(
      (detail) => {
        finish(() => {
          show(detail);
        });
      },
      (error: unknown) => {
        finish(() => {
          const message = errorMessage(error);
          if (isLost(error)) {
            onLost();
            dispatch({ type: "failed", conversation, message });
          } else {
            dispatch({ type: "failed", conversation, message, operation: "read" });
          }
        });
      },
    );
  };
  return {
    load: () => {
      dropFirst();
      loadOnOpen();
    },
    loadOnOpen,
    cancel: () => {
      dropFirst();
      const prior = reading;
      reading = undefined;
      prior?.abort();
    },
  };
}

/** What the saved conversation says more of than the event does. */
const isNews = ({ type }: StreamEvent): boolean => type === "run_end" || type === "dipper";

export function watchConversation(
  conversation: string,
  api: ChatApi,
  callbacks: WatchCallbacks,
): ConversationWatch {
  let live = true;
  const { effects, kept } = callbacks;
  // A new watch's first "idle" may come before the message just sent starts its run.
  let trustsIdle = kept;
  let opened = false;
  const onLost = (): void => {
    // Nothing more comes of it, so a dropped stream isn't asked for again.
    stream.stop();
    callbacks.onLost();
  };
  const history = createHistoryLoader(conversation, api, { ...callbacks, onLost }, () => live);
  const stream = watchWithRetry((watcher) => api.watch(conversation, watcher), {
    onOpen: () => {
      if (!live) {
        return;
      }
      trustsIdle ||= opened;
      opened = true;
      callbacks.dispatch({ type: "connection", connected: true });
      history.loadOnOpen();
      callbacks.onOpen();
    },
    onDrop: () => {
      callbacks.dispatch({ type: "connection", connected: false });
      history.load();
    },
    onEvent: (event) => {
      if (!live || (event.type === "idle" && !trustsIdle)) {
        return;
      }
      if (event.type === "open_conversation") {
        callbacks.onOpenConversation(event.conversation);
        return;
      }
      callbacks.dispatch({ type: "event", event });
      effects?.onEvent(event);
      if (event.type === "closed") {
        stream.stop();
        callbacks.onClosed();
      } else if (isNews(event)) {
        history.load();
        callbacks.onRunEnd();
      }
    },
  });
  return {
    id: conversation,
    load: history.load,
    reconnect: stream.reconnect,
    stop: () => {
      live = false;
      history.cancel();
      stream.stop();
      effects?.stop();
    },
  };
}
