// One conversation's event stream and the history reads it triggers. The session chooses which
// conversation to watch and supplies the reducer and browser effects.
import type { StreamEvent } from "@dipper/agent/browser";
import { errorMessage, hasCode } from "../data/load.ts";
import type { ChatApi } from "./chat-api.ts";
import type { ChatAction } from "./state.ts";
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
  readonly effects: ConversationEffects | undefined;
  /** Whether the view was kept from an earlier watch, which may have missed the end of a run. */
  readonly kept: boolean;
}

function createHistoryLoader(
  conversation: string,
  api: ChatApi,
  dispatch: (action: ChatAction) => void,
  isLive: () => boolean,
): { load: (onRefused?: () => void) => void; cancel: () => void } {
  let reading: AbortController | undefined;
  const cancel = (): void => {
    const prior = reading;
    reading = undefined;
    prior?.abort();
  };
  const load = (onRefused?: () => void): void => {
    if (!isLive()) {
      return;
    }
    cancel();
    const current = new AbortController();
    reading = current;
    const finished = (): boolean => {
      // A transport that completes after cancellation must also leave the newer history alone.
      if (reading !== current) {
        return false;
      }
      reading = undefined;
      return true;
    };
    void api.get(conversation, current.signal).then(
      (detail) => {
        if (finished()) {
          dispatch({ type: "loaded", conversation, detail });
        }
      },
      (error: unknown) => {
        if (finished()) {
          const failed = { type: "failed", conversation, message: errorMessage(error) } as const;
          if (hasCode(error, "forbidden") || hasCode(error, "not_found")) {
            onRefused?.();
            dispatch(failed);
          } else {
            // The run goes on without this read, and the next one may succeed.
            dispatch({ ...failed, operation: "load" });
          }
        }
      },
    );
  };
  return { load, cancel };
}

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
  const { load, cancel } = createHistoryLoader(conversation, api, callbacks.dispatch, () => live);
  const stream = watchWithRetry((watcher) => api.watch(conversation, watcher), {
    onOpen: () => {
      if (!live) {
        return;
      }
      trustsIdle ||= opened;
      opened = true;
      callbacks.dispatch({ type: "connection", connected: true });
      load();
      callbacks.onOpen();
    },
    onDrop: () => {
      callbacks.dispatch({ type: "connection", connected: false });
      load(() => {
        stream.stop();
      });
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
      if (event.type === "run_end" || event.type === "dipper") {
        load();
        callbacks.onRunEnd();
      }
    },
  });
  return {
    id: conversation,
    load: () => {
      load();
    },
    reconnect: stream.reconnect,
    stop: () => {
      live = false;
      cancel();
      stream.stop();
      effects?.stop();
    },
  };
}
