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
}

function createHistoryLoader(
  conversation: string,
  api: ChatApi,
  dispatch: (action: ChatAction) => void,
  isLive: () => boolean,
): (onRefused?: () => void) => void {
  let request = 0;
  return (onRefused) => {
    const version = ++request;
    const latest = (): boolean => isLive() && version === request;
    void api.get(conversation).then(
      (detail) => {
        if (!latest()) {
          return;
        }
        dispatch({ type: "loaded", conversation, detail });
      },
      (error: unknown) => {
        if (latest()) {
          if (hasCode(error, "forbidden")) {
            onRefused?.();
          }
          dispatch({ type: "failed", conversation, message: errorMessage(error) });
        }
      },
    );
  };
}

export function watchConversation(
  conversation: string,
  api: ChatApi,
  callbacks: WatchCallbacks,
): ConversationWatch {
  let live = true;
  let opens = 0;
  const { effects } = callbacks;
  const load = createHistoryLoader(conversation, api, callbacks.dispatch, () => live);
  const stream = watchWithRetry((watcher) => api.watch(conversation, watcher), {
    onOpen: () => {
      if (!live) {
        return;
      }
      opens += 1;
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
      if (!live || (event.type === "idle" && opens < 2)) {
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
      stream.stop();
      effects?.stop();
    },
  };
}
