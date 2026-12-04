// The chat's state and actions: the person's conversations, the one open, its events while the
// panel shows it, and what the person sends. Leaving a page doesn't stop a chat, since the agent
// runs on the server (concept/chat.md#conversations).
import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type Dispatch,
} from "react";
import type { OpenAppStore } from "../data/open-app.ts";
import type { ChatController } from "./chat-controller.ts";
export type { ChatController } from "./chat-controller.ts";
import type { ChatApi, Message } from "./chat-api.ts";
import { useChatCatalog } from "./chat-catalog.ts";
import { runsFullPage } from "./full-page.ts";
import { askPanel, offerFullPage } from "./panel-size.ts";
import { chatReducer, EMPTY_VIEW, type ChatAction } from "./state.ts";
import { useActions } from "./use-chat-actions.ts";
import { NO_CONVERSATIONS, type Listing } from "./use-conversations.ts";
import { useFast } from "./use-fast.ts";
import { useRoutines } from "./use-routines.ts";
import { useThinking } from "./use-thinking.ts";
import { useDelivery, useFirstSend, useSend } from "./use-send.ts";
import { useWatch, type Openings } from "./use-watch.ts";

interface WatchSyncParts {
  readonly api: ChatApi;
  readonly store: OpenAppStore;
  readonly dispatch: Dispatch<ChatAction>;
  readonly current: string | undefined;
  readonly openings: Openings;
  readonly refresh: () => void;
  readonly select: (id: string) => void;
}

function useRoutineWatchSync({
  api,
  store,
  dispatch,
  current,
  openings,
  refresh,
  select,
}: WatchSyncParts) {
  const readAgainRef = useRef<() => void>(() => undefined);
  const onRoutineRan = useCallback(() => {
    readAgainRef.current();
  }, []);
  const routines = useRoutines(api, current, onRoutineRan);
  const refreshRoutines = routines.refresh;
  const refreshAll = useCallback(() => {
    refresh();
    refreshRoutines();
  }, [refresh, refreshRoutines]);
  const onOpenConversation = useCallback(
    (conversationId: string) => {
      refreshAll();
      select(conversationId);
    },
    [refreshAll, select],
  );
  const readCurrent = useWatch(current, {
    api,
    dispatch,
    store,
    onRunEnd: refreshAll,
    onOpenConversation,
    openings,
  });
  const readAgain = useCallback(() => {
    readCurrent();
    refreshAll();
  }, [readCurrent, refreshAll]);
  useLayoutEffect(() => {
    readAgainRef.current = readAgain;
  }, [readAgain]);
  return { routines, readCurrent, readAgain };
}

/** A send in a new conversation, which replaces the open one after `startNew` clears it. */
interface NewChat {
  readonly replace: boolean;
  readonly startNew: () => void;
}

/**
 * A send that makes the chat a full page for a skill that builds something (full-page.ts). In the
 * open conversation it is an offer, which a person who docked it by hand has turned down. A new
 * conversation was never docked by hand, and its panel may not be open yet, so it is asked for.
 */
function useSkillSend(
  deliver: (message: Message, fresh?: boolean) => void,
  fresh?: NewChat,
): ChatController["send"] {
  const { skills } = useChatCatalog();
  const replace = fresh?.replace;
  const startNew = fresh?.startNew;
  return useCallback(
    (message: Message) => {
      if (replace === true) {
        startNew?.();
      }
      if (runsFullPage(message.text, skills)) {
        (startNew === undefined ? offerFullPage : askFullPage)();
      }
      deliver(message, replace);
    },
    [deliver, skills, replace, startNew],
  );
}

const askFullPage = (): void => {
  askPanel("full");
};

export function useChat(
  api: ChatApi,
  store: OpenAppStore,
  list: Listing,
): { chat: ChatController; sendNew: ChatController["send"] } {
  const { conversations, failure: listFailure, refresh } = list;
  const [view, dispatch] = useReducer(chatReducer, EMPTY_VIEW);
  const current = view.conversation;
  const [openings] = useState<Openings>(() => new Map());
  const prepare = useDelivery(api, store, refresh);
  const { start, stopFirst } = useFirstSend(api, {
    dispatch,
    openings,
    fast: view.fast === true,
    thinking: view.thinking,
  });
  const deliver = useSend({ current, running: view.running, prepare, start, dispatch });
  const send = useSkillSend(deliver);
  const actions = useActions({ api, view, send, dispatch, refresh, stopFirst });
  const { routines, readCurrent, readAgain } = useRoutineWatchSync({
    api,
    store,
    dispatch,
    current,
    openings,
    refresh,
    select: actions.select,
  });
  const { startNew } = actions;
  const replace = current !== undefined || view.starting === true;
  const sendNew = useSkillSend(deliver, { replace, startNew });
  const fast = useFast(api, view, dispatch, readCurrent);
  const thinking = useThinking(api, view, dispatch, readCurrent);
  const chat: ChatController = useMemo(
    () => ({
      ...actions,
      fast,
      thinking,
      routines,
      current,
      view,
      conversations: conversations ?? NO_CONVERSATIONS,
      listed: conversations !== undefined,
      listFailure,
      readAgain,
    }),
    [actions, fast, thinking, routines, current, view, conversations, listFailure, readAgain],
  );
  return { chat, sendNew };
}
