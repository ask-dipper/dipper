// React adapter over the plain-TypeScript Chat Session module (`chat-session.ts`): wires browser
// side effects (`ChatHost`), subscribes via `useSyncExternalStore`, and adds sends that start a new chat.
import type { PageContext, StreamEvent } from "@dipper/agent/browser";
import { useCallback, useLayoutEffect, useMemo, useSyncExternalStore } from "react";
import {
  reportDraftChanged,
  reportEventsChanged,
  reportHubChanged,
  reportRoutinesChanged,
  reportWrote,
  subscribeRoutinesChanged,
} from "../data/change-signal.ts";
import type { OpenApp, OpenAppStore } from "../data/open-app.ts";
import type { Message } from "../page-chat.ts";
import { navigate } from "../navigation/router.tsx";
import { pageTitleNow } from "../states/title.ts";
import { setAccent } from "../theme/accent.ts";
import { setMode } from "../theme/mode.ts";
import type { ChatApi } from "./chat-api.ts";
import type { ChatController } from "./chat-controller.ts";
import { createChatSession, type ChatHost } from "./chat-session.ts";
import { selectedIn } from "./mentions.ts";
import { askPanel } from "./panel-size.ts";
import { pointer } from "./point.tsx";
import { stopPointing } from "./pointing.ts";
import { NO_CONVERSATIONS, type Listing } from "./use-conversations.ts";

/** The page on screen: its address and the title its tab shows. */
function placeOf(): PageContext {
  const { pathname, search, hash } = window.location;
  const title = pageTitleNow();
  return { path: `${pathname}${search}${hash}`, ...(title === undefined ? {} : { title }) };
}

/** The page the person is on, with the first named component of the open app selected. */
function pageOf(store: OpenAppStore, text: string): PageContext {
  const place = placeOf();
  const open = store.get();
  if (open === undefined) {
    return place;
  }
  const selected = selectedComponent(open, text);
  const documentFocus = open.document?.focus();
  return {
    ...place,
    app: open.app,
    ...(open.hub === undefined ? {} : { hub: open.hub }),
    inputs: open.inputs,
    ...(open.workbook?.selection === undefined ? {} : { workbook: open.workbook.selection }),
    ...(documentFocus === undefined ? {} : { document: documentFocus }),
    ...(selected === undefined ? {} : { selected }),
  };
}

function showChoice(event: StreamEvent): void {
  if (event.type === "mode") {
    setMode(event.mode);
  }
  if (event.type === "accent") {
    setAccent(event.accent);
  }
}

function reportChanges(tool: string): void {
  reportWrote();
  if (tool.startsWith("event.")) {
    reportEventsChanged();
  }
  if (tool.startsWith("app.")) {
    reportDraftChanged();
  }
  if (tool.startsWith("hub.")) {
    reportHubChanged();
  }
  if (tool.startsWith("routine.")) {
    reportRoutinesChanged();
  }
}

function follow(
  opened: {
    readonly path: string;
    readonly app?: string;
    readonly hub?: string;
    readonly inputs?: OpenApp["inputs"];
  },
  open: OpenApp | undefined,
): void {
  if (open !== undefined && open.app.id === opened.app && open.hub?.id === opened.hub) {
    if (Object.keys(opened.inputs ?? {}).length > 0) {
      open.apply(opened.inputs ?? {});
    }
    return;
  }
  navigate(opened.path);
}

function browserChatHost(store: OpenAppStore): ChatHost {
  return {
    pageContext: (text) => pageOf(store, text),
    watch: () => {
      const point = pointer(store);
      return {
        onEvent: (event) => {
          point(event);
          if (event.type === "open") {
            askPanel("docked");
            follow(event, store.get());
          }
          showChoice(event);
          if (event.type === "questions_closed") {
            reportRoutinesChanged();
          }
          if (event.type === "tool_end" && event.ok && event.wrote === true) {
            reportChanges(event.tool);
            if (event.tool === "app.workbook.edit" || event.tool === "app.workbook.refresh") {
              store.get()?.workbook?.refresh();
            }
          }
        },
        stop: () => {
          stopPointing();
        },
      };
    },
    onRoutinesChanged: reportRoutinesChanged,
    subscribeRoutinesChanged,
  };
}

export function useChat(
  api: ChatApi,
  store: OpenAppStore,
  list: Listing,
): { chat: ChatController; sendNew: ChatController["send"] } {
  const { conversations, refresh } = list;
  const session = useMemo(
    () =>
      createChatSession({
        api,
        refreshConversations: refresh,
        host: browserChatHost(store),
      }),
    [api, store, refresh],
  );
  useLayoutEffect(() => session.connect(), [session]);
  const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const sendNew = useCallback(
    (message: Message) => {
      const { current, view } = session.getSnapshot();
      const replace = current !== undefined || view.starting === true;
      if (replace) {
        session.startNew();
      }
      session.send(message, replace);
    },
    [session],
  );
  const chat: ChatController = useMemo(
    () => ({
      conversations: conversations ?? NO_CONVERSATIONS,
      readAgain: session.readAgain,
      ...snapshot,
      send: session.send,
      answer: session.answer,
      stop: session.stop,
      withdraw: session.withdraw,
      select: session.select,
      startNew: session.startNew,
      remove: session.remove,
    }),
    [conversations, session, snapshot],
  );
  return { chat, sendNew };
}

function selectedComponent(open: OpenApp, text: string) {
  const named = selectedIn(text);
  return open.components?.some(({ id }) => id === named) === true ? named : undefined;
}
